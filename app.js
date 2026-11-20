// ==========================================
// CONFIGURACIÓN DE SUPABASE
// ==========================================
const SUPABASE_URL = "https://tkbefmpebkcnactixeey.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_fOsForK5vIsGJXfgGuJuDQ_dbkPH4ew";

const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ==========================================
// VARIABLES GLOBALES DEL SISTEMA
// ==========================================
let products = [];
let cart = JSON.parse(localStorage.getItem('pos_cart')) || [];
let selectedCategory = 'Todos';
let selectedPaymentMethod = 'cash';
let barcodeBuffer = "";
let barcodeTimer = null;

function saveCartState() {
  localStorage.setItem('pos_cart', JSON.stringify(cart));
}

// ==========================================
// MÓDULO DE TEMA (CLARO / OSCURO / SISTEMA)
// ==========================================
function applyTheme(theme) {
  const root = document.documentElement;
  const icon = document.getElementById('theme-icon');
  const text = document.getElementById('theme-text');

  if (theme === 'dark') {
    root.classList.add('dark');
    if (icon) icon.className = 'fa-solid fa-moon';
    if (text) text.textContent = 'Oscuro';
    localStorage.setItem('pos_theme', 'dark');
  } else if (theme === 'light') {
    root.classList.remove('dark');
    if (icon) icon.className = 'fa-solid fa-sun';
    if (text) text.textContent = 'Claro';
    localStorage.setItem('pos_theme', 'light');
  } else {
    localStorage.removeItem('pos_theme');
    const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    root.classList.toggle('dark', systemPrefersDark);
    if (icon) icon.className = 'fa-solid fa-circle-half-stroke';
    if (text) text.textContent = systemPrefersDark ? 'Auto Oscuro' : 'Auto Claro';
  }
}

window.toggleTheme = function() {
  const currentTheme = localStorage.getItem('pos_theme');
  if (!currentTheme) {
    applyTheme('dark');
  } else if (currentTheme === 'dark') {
    applyTheme('light');
  } else {
    applyTheme('auto');
  }
};

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (!localStorage.getItem('pos_theme')) {
    applyTheme('auto');
  }
});

// ==========================================
// INICIALIZACIÓN Y CONTROL DE AUTENTICACIÓN
// ==========================================
document.addEventListener('DOMContentLoaded', async () => {
  applyTheme(localStorage.getItem('pos_theme') || 'auto');

  const { data: { session } } = await supabaseClient.auth.getSession();
  const loginContainer = document.getElementById('login-container');

  if (!session) {
    if (loginContainer) loginContainer.style.display = 'flex';
    return;
  }

  if (loginContainer) loginContainer.style.display = 'none';

  await loadProductsFromSupabase();
  setupBarcodeScanner();
  renderCart();
  await cargarHistorialVentas();
  setupSupabaseRealtime();
  setupGlobalCorteListener();
});

window.handleLogin = async function(event) {
  event.preventDefault();

  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-password').value;
  const errorDiv = document.getElementById('login-error');

  const { error } = await supabaseClient.auth.signInWithPassword({
    email,
    password
  });

  if (error) {
    if (errorDiv) {
      errorDiv.textContent = "Correo o contraseña incorrectos.";
      errorDiv.classList.remove('hidden');
    }
    return;
  }

  window.location.reload();
};

// ==========================================
// SINCRONIZACIÓN CON SUPABASE
// ==========================================
async function loadProductsFromSupabase() {
  const { data, error } = await supabaseClient
    .from('products')
    .select('*')
    .order('name', { ascending: true });

  if (error) {
    console.warn('Modo offline: cargando inventario local', error);
    products = JSON.parse(localStorage.getItem('pos_products')) || [];
  } else {
    products = data || [];
    localStorage.setItem('pos_products', JSON.stringify(products));
  }

  initUI();
}

// ==========================================
// LECTOR DE CÓDIGO DE BARRAS
// ==========================================
function setupBarcodeScanner() {
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.id !== 'search-input') return;

    if (e.key === 'Enter') {
      if (barcodeBuffer.trim().length > 0) {
        processBarcodeScan(barcodeBuffer.trim());
        barcodeBuffer = "";
      }
    } else if (e.key.length === 1) {
      barcodeBuffer += e.key;
      clearTimeout(barcodeTimer);
      barcodeTimer = setTimeout(() => {
        barcodeBuffer = "";
      }, 100);
    }
  });
}

function processBarcodeScan(code) {
  const product = products.find(p => String(p.barcode) === code || String(p.id) === code);
  if (product) {
    addToCart(product.id);
  } else {
    alert(`Producto no registrado con código: ${code}`);
  }
}

// ==========================================
// GESTIÓN DEL CARRITO
// ==========================================
window.addToCart = function(productId) {
  const product = products.find(p => String(p.id) === String(productId));
  if (!product) return;

  if (Number(product.stock) <= 0) {
    alert('Sin stock disponible para este producto.');
    return;
  }

  const existingItem = cart.find(item => String(item.id) === String(productId));
  if (existingItem) {
    if (existingItem.quantity < Number(product.stock)) {
      existingItem.quantity++;
    } else {
      alert('Límite de stock alcanzado.');
    }
  } else {
    cart.push({
      id: product.id,
      name: product.name,
      price: Number(product.price || 0),
      cost_price: Number(product.cost_price || 0),
      stock: Number(product.stock || 0),
      quantity: 1
    });
  }

  saveCartState();
  renderCart();
};

function renderCart() {
  const container = document.getElementById('cart-items');
  const btnPay = document.getElementById('btn-pay');
  if (!container) return;

  container.innerHTML = '';
  let subtotal = 0;

  if (cart.length === 0) {
    container.innerHTML = `<div class="cart-empty">El carrito está vacío</div>`;
    if (btnPay) btnPay.setAttribute('disabled', 'true');
  } else {
    if (btnPay) btnPay.removeAttribute('disabled');

    cart.forEach(item => {
      const price = Number(item.price || 0);
      const itemSubtotal = price * item.quantity;
      subtotal += itemSubtotal;

      container.innerHTML += `
        <div class="cart-item-row">
          <div class="cart-item-info">
            <p class="cart-item-name">${item.name}</p>
            <p class="cart-item-unit">Q ${price.toFixed(2)} c/u</p>
          </div>

          <div class="cart-qty-controls">
            <button onclick="updateCartQuantity('${item.id}', ${item.quantity - 1})" class="qty-btn">-</button>
            <input type="number" min="1" max="${item.stock}" value="${item.quantity}"
              onchange="updateCartQuantity('${item.id}', this.value)" class="qty-input">
            <button onclick="updateCartQuantity('${item.id}', ${item.quantity + 1})" class="qty-btn">+</button>
          </div>

          <div class="cart-item-right">
            <span class="cart-item-subtotal">Q ${itemSubtotal.toFixed(2)}</span>
            <button onclick="removeFromCart('${item.id}')" class="cart-remove-btn" title="Quitar">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </div>
      `;
    });
  }

  const subtotalEl = document.getElementById('cart-subtotal');
  const totalEl = document.getElementById('cart-total');
  if (subtotalEl) subtotalEl.textContent = `Q ${subtotal.toFixed(2)}`;
  if (totalEl) totalEl.textContent = `Q ${subtotal.toFixed(2)}`;
}

window.updateCartQuantity = function(productId, newQty) {
  const qty = parseInt(newQty, 10);
  const item = cart.find(i => String(i.id) === String(productId));
  if (!item) return;

  if (isNaN(qty) || qty <= 0) {
    removeFromCart(productId);
    return;
  }

  if (qty > Number(item.stock)) {
    alert(`Solo hay ${item.stock} unidades disponibles en stock.`);
    item.quantity = Number(item.stock);
  } else {
    item.quantity = qty;
  }

  saveCartState();
  renderCart();
};

window.removeFromCart = function(productId) {
  cart = cart.filter(item => String(item.id) !== String(productId));
  saveCartState();
  renderCart();
};

window.clearCart = function() {
  cart = [];
  saveCartState();
  renderCart();
};

// ==========================================
// NAVEGACIÓN Y RENDERIZADO
// ==========================================
window.switchTab = function(tabId) {
  document.querySelectorAll('main').forEach(el => el.classList.add('hidden'));
  document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));

  const targetView = document.getElementById(`view-${tabId}`);
  const targetBtn = document.getElementById(`btn-${tabId}`);

  if (targetView) targetView.classList.remove('hidden');
  if (targetBtn) targetBtn.classList.add('active');

  if (tabId === 'cash') updateCashCutView();
  if (tabId === 'sales') cargarHistorialVentas();
  if (tabId === 'inventory') renderInventory();
};

function initUI() {
  renderCategories();
  renderProducts();
  renderInventory();
}

function renderCategories() {
  const container = document.getElementById('categories-container');
  if (!container) return;

  const categories = ['Todos', ...new Set(products.map(p => p.category || 'General'))];
  container.innerHTML = categories.map(cat => `
    <button onclick="filterByCategory('${cat}')" class="category-chip ${selectedCategory === cat ? 'active' : ''}">${cat}</button>
  `).join('');
}

window.filterByCategory = function(category) {
  selectedCategory = category;
  renderCategories();
  renderProducts();
};

window.filterProducts = function() {
  renderProducts();
};

function renderProducts() {
  const container = document.getElementById('products-grid');
  if (!container) return;

  const query = (document.getElementById('search-input')?.value || '').toLowerCase().trim();
  let filtered = products;

  if (selectedCategory !== 'Todos') {
    filtered = filtered.filter(p => (p.category || 'General') === selectedCategory);
  }

  if (query !== '') {
    filtered = filtered.filter(p =>
      (p.name || '').toLowerCase().includes(query) ||
      (p.barcode && String(p.barcode).toLowerCase().includes(query))
    );
  }

  container.innerHTML = filtered.map(p => `
    <div onclick="addToCart('${p.id}')" class="product-card">
      <div>
        <div class="product-card-icon"><i class="fa-solid ${p.icon || 'fa-box'}"></i></div>
        <h4 class="product-card-title">${p.name}</h4>
        <p class="product-card-stock">Stock: ${Number(p.stock || 0)}</p>
      </div>
      <span class="product-card-price">Q ${Number(p.price || 0).toFixed(2)}</span>
    </div>
  `).join('');
}

function renderInventory() {
  const tbody = document.getElementById('inventory-table-body');
  if (!tbody) return;

  tbody.innerHTML = products.map(p => {
    const cost = Number(p.cost_price || 0);
    const price = Number(p.price || 0);
    const profit = price - cost;
    const margin = cost > 0 ? ((profit / cost) * 100).toFixed(0) : 100;

    return `
      <tr>
        <td>${p.name}</td>
        <td>${p.category || 'General'}</td>
        <td>Q ${cost.toFixed(2)}</td>
        <td>Q ${price.toFixed(2)}</td>
        <td class="profit-cell">+Q ${profit.toFixed(2)} (${margin}%)</td>
        <td>${Number(p.stock || 0)}</td>
        <td class="text-right">${p.barcode || 'S/C'}</td>
        <td class="text-right">
          <div class="table-actions">
            <button onclick="openEditModal('${p.id}')" class="action-icon-btn" title="Editar">
              <i class="fa-solid fa-pen"></i>
            </button>
            <button onclick="addStock('${p.id}', ${Number(p.stock || 0)})" class="action-icon-btn" title="Agregar Stock">
              <i class="fa-solid fa-plus"></i>
            </button>
            <button onclick="deleteProduct('${p.id}')" class="action-icon-btn" title="Eliminar">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// ==========================================
// MODALES: NUEVO PRODUCTO, EDITAR Y MONTO LIBRE
// ==========================================
window.openProductModal = function() {
  const modal = document.getElementById('modal-product');
  if (modal) modal.classList.remove('hidden');
};

window.closeProductModal = function() {
  const modal = document.getElementById('modal-product');
  if (modal) modal.classList.add('hidden');
};

window.saveNewProduct = async function() {
  const name = document.getElementById('new-prod-name').value.trim();
  const category = document.getElementById('new-prod-category').value.trim() || 'General';
  const cost_price = parseFloat(document.getElementById('new-prod-cost').value) || 0;
  const price = parseFloat(document.getElementById('new-prod-price').value) || 0;
  const stock = parseInt(document.getElementById('new-prod-stock').value, 10) || 0;
  const rawBarcode = document.getElementById('new-prod-barcode').value.trim();
  const barcode = rawBarcode !== "" ? rawBarcode : null;

  if (!name || price <= 0) {
    alert('Ingresa un nombre y un precio de venta válido.');
    return;
  }

  const { error } = await supabaseClient
    .from('products')
    .insert([{ name, category, cost_price, price, stock, barcode }]);

  if (error) {
    alert('Error al guardar producto: ' + error.message);
    return;
  }

  document.getElementById('new-prod-name').value = '';
  document.getElementById('new-prod-category').value = '';
  document.getElementById('new-prod-cost').value = '';
  document.getElementById('new-prod-price').value = '';
  document.getElementById('new-prod-stock').value = '';
  document.getElementById('new-prod-barcode').value = '';

  closeProductModal();
  await loadProductsFromSupabase();
};

window.openEditModal = function(id) {
  const prod = products.find(p => String(p.id) === String(id));
  if (!prod) return;

  document.getElementById('edit-product-id').value = prod.id;
  document.getElementById('edit-name').value = prod.name || '';
  document.getElementById('edit-category').value = prod.category || '';
  document.getElementById('edit-cost').value = Number(prod.cost_price || 0);
  document.getElementById('edit-price').value = Number(prod.price || 0);
  document.getElementById('edit-barcode').value = prod.barcode || '';

  const modal = document.getElementById('modal-edit');
  if (modal) modal.classList.remove('hidden');
};

window.closeEditModal = function() {
  const modal = document.getElementById('modal-edit');
  if (modal) modal.classList.add('hidden');
};

window.saveEditedProduct = async function() {
  const id = document.getElementById('edit-product-id').value;
  const name = document.getElementById('edit-name').value.trim();
  const category = document.getElementById('edit-category').value.trim() || 'General';
  const cost_price = parseFloat(document.getElementById('edit-cost').value) || 0;
  const price = parseFloat(document.getElementById('edit-price').value);
  const rawBarcode = document.getElementById('edit-barcode').value.trim();
  const barcode = rawBarcode !== "" ? rawBarcode : null;

  if (!name || isNaN(price) || price <= 0) {
    alert('Completa el nombre y un precio de venta válido.');
    return;
  }

  const { error } = await supabaseClient
    .from('products')
    .update({ name, category, cost_price, price, barcode })
    .eq('id', id);

  if (error) {
    alert('Error al actualizar: ' + error.message);
    return;
  }

  closeEditModal();
  await loadProductsFromSupabase();
};

window.deleteProduct = async function(productId) {
  if (!confirm("¿Eliminar este producto del inventario?")) return;

  const { error } = await supabaseClient.from('products').delete().eq('id', productId);
  if (error) {
    alert("Error al eliminar el producto.");
  } else {
    await loadProductsFromSupabase();
  }
};

window.addStock = async function(productId, currentStock) {
  const input = prompt(`Stock actual: ${currentStock}\n¿Cuántas unidades deseas agregar?:`, "0");
  const quantityToAdd = parseInt(input, 10);

  if (isNaN(quantityToAdd) || quantityToAdd <= 0) return;

  const newStock = Number(currentStock) + quantityToAdd;
  const { error } = await supabaseClient.from('products').update({ stock: newStock }).eq('id', productId);

  if (error) {
    alert("Error al sumar el stock.");
  } else {
    await loadProductsFromSupabase();
  }
};

window.openCustomItemModal = function() {
  const nombre = prompt("Nombre del producto o servicio libre:");
  if (!nombre || nombre.trim() === "") return;

  const precioInput = prompt(`Precio de venta para "${nombre}":`, "0.00");
  const precio = parseFloat(precioInput);

  if (isNaN(precio) || precio <= 0) {
    alert("Precio no válido.");
    return;
  }

  cart.push({
    id: 'custom_' + Date.now(),
    name: nombre.trim(),
    price: precio,
    cost_price: 0,
    stock: 9999,
    quantity: 1
  });

  saveCartState();
  renderCart();
};

// ==========================================
// COBRO, HISTORIAL Y CORTE DE CAJA
// ==========================================
document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'pay-amount-input') {
    const totalPayElement = document.getElementById('modal-total-pay');
    const changeText = document.getElementById('pay-change-text');
    if (!totalPayElement || !changeText) return;

    const total = parseFloat(totalPayElement.textContent.replace(/[^0-9.]/g, '')) || 0;
    const paid = parseFloat(e.target.value) || 0;
    const change = paid - total;
    changeText.textContent = `Q ${change >= 0 ? change.toFixed(2) : '0.00'}`;
  }
});

window.openPaymentModal = function() {
  if (cart.length === 0) {
    alert("El carrito está vacío.");
    return;
  }

  const total = cart.reduce((sum, item) => sum + (Number(item.price || 0) * Number(item.quantity || 1)), 0);
  const modalPayment = document.getElementById('modal-payment');
  const totalPayElement = document.getElementById('modal-total-pay');
  const payInput = document.getElementById('pay-amount-input');
  const changeText = document.getElementById('pay-change-text');

  if (totalPayElement) totalPayElement.textContent = `Q ${total.toFixed(2)}`;
  if (payInput) payInput.value = '';
  if (changeText) changeText.textContent = 'Q 0.00';
  if (modalPayment) modalPayment.classList.remove('hidden');
};

window.closePaymentModal = function() {
  const modalPayment = document.getElementById('modal-payment');
  if (modalPayment) modalPayment.classList.add('hidden');
};

window.processSale = async function() {
  if (cart.length === 0) return;

  const total = cart.reduce((sum, item) => sum + (Number(item.price || 0) * Number(item.quantity || 1)), 0);
  const payInput = document.getElementById('pay-amount-input');
  const payAmount = (payInput && payInput.value !== '') ? parseFloat(payInput.value) : total;
  const cambio = payAmount - total;

  if (payAmount < total) {
    alert("El monto ingresado es menor al total a pagar.");
    return;
  }

  const { data: { user } } = await supabaseClient.auth.getUser();
  const userEmail = user ? user.email : 'desconocido';

  for (const item of cart) {
    if (String(item.id).startsWith('custom_')) continue;
    const nuevoStock = Math.max(0, Number(item.stock || 0) - Number(item.quantity || 1));
    await supabaseClient
      .from('products')
      .update({ stock: nuevoStock })
      .eq('id', item.id);
  }

  const { data: insertedSale, error: saleError } = await supabaseClient
    .from('sales')
    .insert([{
      total,
      payment_method: selectedPaymentMethod || 'Efectivo',
      items: cart,
      user_email: userEmail
    }])
    .select();

  if (saleError) {
    alert("Error al guardar la venta.");
    return;
  }

  const saleDetails = {
    id: insertedSale && insertedSale[0] ? insertedSale[0].id : Math.floor(1000 + Math.random() * 9000),
    fecha: new Date().toLocaleString('es-GT'),
    items: [...cart],
    total,
    pago: payAmount,
    cambio
  };

  cart = [];
  saveCartState();
  renderCart();
  closePaymentModal();

  await loadProductsFromSupabase();
  await cargarHistorialVentas();
  renderAndShowTicket(saleDetails);
};

async function cargarHistorialVentas() {
  const tbody = document.getElementById('sales-table-body');
  const totalDayEl = document.getElementById('sales-total-day');
  if (!tbody) return;

  const { data: ventas, error } = await supabaseClient
    .from('sales')
    .select('*')
    .order('created_at', { ascending: false });

  if (error || !ventas || ventas.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="ticket-center">No hay ventas registradas.</td></tr>`;
    if (totalDayEl) totalDayEl.textContent = 'Q 0.00';
    return;
  }

  const ventasAgrupadas = {};
  let totalGlobal = 0;

  ventas.forEach(venta => {
    const monto = Number(venta.total || 0);
    totalGlobal += monto;

    const fechaKey = new Date(venta.created_at).toLocaleDateString('es-GT', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });

    if (!ventasAgrupadas[fechaKey]) {
      ventasAgrupadas[fechaKey] = { fecha: fechaKey, ventasDelDia: [], totalDia: 0 };
    }
    ventasAgrupadas[fechaKey].ventasDelDia.push(venta);
    ventasAgrupadas[fechaKey].totalDia += monto;
  });

  tbody.innerHTML = '';

  Object.values(ventasAgrupadas).forEach(grupo => {
    tbody.innerHTML += `
      <tr class="date-group-row">
        <td colspan="6">Fecha: ${grupo.fecha}</td>
        <td class="text-right">Total Día: Q ${grupo.totalDia.toFixed(2)}</td>
      </tr>
    `;

    grupo.ventasDelDia.forEach(venta => {
      const hora = new Date(venta.created_at).toLocaleTimeString('es-GT', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      });

      let itemsArray = venta.items;
      if (typeof itemsArray === 'string') {
        try { itemsArray = JSON.parse(itemsArray); } catch (e) { itemsArray = []; }
      }

      const resumenItems = Array.isArray(itemsArray)
        ? itemsArray.map(p => `${p.name || 'Producto'} (${p.quantity || 1})`).join(', ')
        : 'Sin detalle';

      const ventaEncoded = encodeURIComponent(JSON.stringify(venta));

      tbody.innerHTML += `
        <tr>
          <td>#${venta.id}</td>
          <td>${hora}</td>
          <td><span class="badge">${venta.user_email || 'General'}</span></td>
          <td><span class="badge">${venta.payment_method || 'Efectivo'}</span></td>
          <td>${resumenItems}</td>
          <td class="text-right">Q ${Number(venta.total || 0).toFixed(2)}</td>
          <td class="text-right">
            <div class="table-actions">
              <button onclick="reimprimirTicket('${ventaEncoded}')" class="action-icon-btn" title="Reimprimir">
                <i class="fa-solid fa-print"></i>
              </button>
              <button onclick="procesarDevolucion('${venta.id}')" class="action-icon-btn" title="Devolución">
                <i class="fa-solid fa-rotate-left"></i> Dev.
              </button>
            </div>
          </td>
        </tr>
      `;
    });
  });

  if (totalDayEl) totalDayEl.textContent = `Q ${totalGlobal.toFixed(2)}`;
}

function renderAndShowTicket(sale) {
  const modalTicket = document.getElementById('modal-ticket');
  const ticketContent = document.getElementById('ticket-content');
  if (!modalTicket || !ticketContent) return;

  const itemsHtml = (sale.items || []).map(item => {
    const cant = Number(item.quantity || 1);
    const precio = Number(item.price || 0);
    return `
      <div class="ticket-line">
        <span>${item.name || 'Producto'} x${cant}</span>
        <span>Q ${(precio * cant).toFixed(2)}</span>
      </div>
    `;
  }).join('');

  ticketContent.innerHTML = `
    <div class="ticket-center">
      <div><strong>MINIMARKET</strong></div>
      <div>${sale.fecha}</div>
      <div>Ticket #${sale.id}</div>
    </div>
    <div class="ticket-items">${itemsHtml}</div>
    <div class="ticket-totals">
      <div class="ticket-total-main">
        <span>TOTAL:</span>
        <span>Q ${Number(sale.total || 0).toFixed(2)}</span>
      </div>
      <div class="ticket-line">
        <span>PAGADO:</span>
        <span>Q ${Number(sale.pago || 0).toFixed(2)}</span>
      </div>
      <div class="ticket-line">
        <span>CAMBIO:</span>
        <span>Q ${Number(sale.cambio || 0).toFixed(2)}</span>
      </div>
    </div>
    <div class="ticket-footer">¡Gracias por su compra!</div>
  `;

  modalTicket.classList.remove('hidden');
}

window.closeTicketModal = function() {
  const modalTicket = document.getElementById('modal-ticket');
  if (modalTicket) modalTicket.classList.add('hidden');
};

window.reimprimirTicket = function(encodedVenta) {
  const venta = JSON.parse(decodeURIComponent(encodedVenta));
  let itemsArray = venta.items;
  if (typeof itemsArray === 'string') {
    try { itemsArray = JSON.parse(itemsArray); } catch (e) { itemsArray = []; }
  }

  renderAndShowTicket({
    id: venta.id,
    fecha: new Date(venta.created_at).toLocaleString('es-GT'),
    items: itemsArray,
    total: Number(venta.total || 0),
    pago: Number(venta.total || 0),
    cambio: 0
  });
};

window.procesarDevolucion = async function(ventaId) {
  if (!confirm(`¿Realizar devolución de la venta #${ventaId}?`)) return;

  const { data: ventaData } = await supabaseClient
    .from('sales')
    .select('*')
    .eq('id', ventaId)
    .single();

  if (!ventaData) return;

  let itemsArray = ventaData.items;
  if (typeof itemsArray === 'string') {
    try { itemsArray = JSON.parse(itemsArray); } catch (e) { itemsArray = []; }
  }

  if (Array.isArray(itemsArray)) {
    for (const item of itemsArray) {
      if (String(item.id).startsWith('custom_')) continue;
      const { data: prodData } = await supabaseClient
        .from('products')
        .select('stock')
        .eq('id', item.id)
        .single();

      if (prodData) {
        const nuevoStock = Number(prodData.stock || 0) + Number(item.quantity || 1);
        await supabaseClient.from('products').update({ stock: nuevoStock }).eq('id', item.id);
      }
    }
  }

  await supabaseClient.from('sales').delete().eq('id', ventaId);
  await loadProductsFromSupabase();
  await cargarHistorialVentas();
};

async function updateCashCutView() {
  const efectivoEl = document.getElementById('cash-sales-total');
  const tarjetaEl = document.getElementById('digital-sales-total');
  const totalEl = document.getElementById('overall-sales-total');

  const { data: ventas } = await supabaseClient.from('sales').select('*');
  let totalEfectivo = 0;
  let totalTarjeta = 0;

  (ventas || []).forEach(venta => {
    const monto = Number(venta.total || 0);
    const metodo = String(venta.payment_method || 'cash').toLowerCase();
    if (metodo.includes('efectivo') || metodo === 'cash') {
      totalEfectivo += monto;
    } else {
      totalTarjeta += monto;
    }
  });

  if (efectivoEl) efectivoEl.textContent = `Q ${totalEfectivo.toFixed(2)}`;
  if (tarjetaEl) tarjetaEl.textContent = `Q ${totalTarjeta.toFixed(2)}`;
  if (totalEl) totalEl.textContent = `Q ${(totalEfectivo + totalTarjeta).toFixed(2)}`;
}

function setupSupabaseRealtime() {
  supabaseClient
    .channel('public:products')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, async () => {
      await loadProductsFromSupabase();
    })
    .subscribe();
}

function setupGlobalCorteListener() {
  supabaseClient
    .channel('corte-global-channel')
    .on('broadcast', { event: 'trigger_corte' }, () => {
      alert("Se ha realizado un Corte de Caja en otra terminal. La sesión se cerrará.");
      localStorage.clear();
      sessionStorage.clear();
      window.location.href = window.location.pathname;
    })
    .subscribe();
}

window.startNewDay = async function() {
  if (!confirm("¿Realizar el Corte de Caja y comenzar un NUEVO DÍA en todas las terminales?")) return;

  try {
    const { data: ventasActuales } = await supabaseClient.from('sales').select('id');
    for (const venta of (ventasActuales || [])) {
      await supabaseClient.from('sales').delete().eq('id', venta.id);
    }

    const channel = supabaseClient.channel('corte-global-channel');
    await channel.subscribe();
    await channel.send({
      type: 'broadcast',
      event: 'trigger_corte',
      payload: { timestamp: Date.now() }
    });
  } finally {
    await supabaseClient.auth.signOut({ scope: 'global' });
    localStorage.clear();
    sessionStorage.clear();
    window.location.href = window.location.pathname;
  }
};