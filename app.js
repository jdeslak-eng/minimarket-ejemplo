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
let allSalesCache = [];
let allCreditsCache = [];
let activeCreditPayment = null; // { creditId, customerName, customerId, saleId, maxBalance }

const ADMIN_TABS = ['inventory', 'credits', 'cash'];
let adminUnlocked = false;
let pendingAdminTab = 'inventory';

function saveCartState() {
  localStorage.setItem('pos_cart', JSON.stringify(cart));
}

function isCreditSale(methodValue) {
  const raw = String(methodValue || '').toLowerCase();
  return raw === 'credit' || raw.includes('crédito') || raw.includes('credito');
}

function getLocalDateKey(dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ==========================================
// RELOJ DEL SISTEMA (HORA ARRIBA / FECHA ABAJO)
// ==========================================
function startSystemClock() {
  const dateEl = document.getElementById('system-date');
  const timeEl = document.getElementById('system-time');
  if (!dateEl && !timeEl) return;

  let timeoutId = null;
  let intervalId = null;

  const updateClock = () => {
    const now = new Date();

    if (timeEl) {
      timeEl.textContent = now.toLocaleTimeString('es-GT', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
    }

    if (dateEl) {
      dateEl.textContent = now.toLocaleDateString('es-GT', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      });
    }
  };

  updateClock();

  const msUntilNextSecond = 1000 - (Date.now() % 1000);
  timeoutId = setTimeout(() => {
    updateClock();
    intervalId = setInterval(updateClock, 1000);
  }, msUntilNextSecond);

  window.addEventListener('beforeunload', () => {
    clearTimeout(timeoutId);
    clearInterval(intervalId);
  }, { once: true });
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
  startSystemClock();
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
// CONTROL DE ACCESO ADMINISTRADOR
// ==========================================
function setAdminSubnavVisible(visible) {
  const subnav = document.getElementById('admin-subnav');
  if (subnav) {
    subnav.classList.toggle('hidden', !visible);
  }
}

window.openAdminGate = function(targetTab = 'inventory') {
  pendingAdminTab = ADMIN_TABS.includes(targetTab) ? targetTab : 'inventory';

  if (adminUnlocked) {
    window.switchTab(pendingAdminTab);
    return;
  }

  const modal = document.getElementById('modal-admin-auth');
  const passInput = document.getElementById('admin-password-input');
  const errorEl = document.getElementById('admin-auth-error');

  if (errorEl) {
    errorEl.textContent = '';
    errorEl.classList.add('hidden');
  }
  if (passInput) {
    passInput.value = '';
  }
  if (modal) {
    modal.classList.remove('hidden');
    setTimeout(() => passInput && passInput.focus(), 50);
  }
};

window.closeAdminAuthModal = function() {
  const modal = document.getElementById('modal-admin-auth');
  const errorEl = document.getElementById('admin-auth-error');
  if (errorEl) errorEl.classList.add('hidden');
  if (modal) modal.classList.add('hidden');
};

window.verifyAdminPassword = async function(event) {
  event.preventDefault();

  const passInput = document.getElementById('admin-password-input');
  const errorEl = document.getElementById('admin-auth-error');
  const submitBtn = document.getElementById('admin-auth-submit');
  const password = passInput ? passInput.value : '';

  if (!password) return;

  if (submitBtn) submitBtn.disabled = true;
  if (errorEl) errorEl.classList.add('hidden');

  try {
    const { data: { user } } = await supabaseClient.auth.getUser();
    const email = user?.email || document.getElementById('login-email')?.value;

    if (!email) {
      throw new Error('No hay sesión activa para verificar la contraseña.');
    }

    const { error } = await supabaseClient.auth.signInWithPassword({
      email,
      password
    });

    if (error) {
      if (errorEl) {
        errorEl.textContent = 'Contraseña de administrador incorrecta.';
        errorEl.classList.remove('hidden');
      }
      return;
    }

    adminUnlocked = true;
    window.closeAdminAuthModal();
    window.switchTab(pendingAdminTab);
  } catch (err) {
    if (errorEl) {
      errorEl.textContent = err.message || 'No se pudo verificar la contraseña.';
      errorEl.classList.remove('hidden');
    }
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
};

window.lockAdminSession = function() {
  adminUnlocked = false;
  setAdminSubnavVisible(false);
  window.switchTab('pos');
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
  let totalArticulos = 0;

  if (cart.length === 0) {
    container.innerHTML = `<div class="cart-empty">El carrito está vacío</div>`;
    if (btnPay) btnPay.setAttribute('disabled', 'true');
  } else {
    if (btnPay) btnPay.removeAttribute('disabled');

    container.innerHTML += `
      <div class="cart-table-head">
        <span class="cart-head-qty">Cant.</span>
        <span>Descripción</span>
        <span class="text-right">P.U.</span>
        <span class="text-right">Importe</span>
        <span></span>
      </div>
    `;

    cart.forEach(item => {
      const qty = Number(item.quantity || 1);
      const price = Number(item.price || 0);
      const importe = price * qty;
      subtotal += importe;
      totalArticulos += qty;

      container.innerHTML += `
        <div class="cart-item-row cart-item-grid">
          <div class="cart-qty-controls">
            <button onclick="updateCartQuantity('${item.id}', ${qty - 1})" class="qty-btn">-</button>
            <input type="number" min="1" max="${item.stock}" value="${qty}"
              onchange="updateCartQuantity('${item.id}', this.value)" class="qty-input" title="Cantidad">
            <button onclick="updateCartQuantity('${item.id}', ${qty + 1})" class="qty-btn">+</button>
          </div>

          <div class="cart-item-info">
            <p class="cart-item-name" title="${item.name}">${item.name}</p>
          </div>

          <div class="cart-item-unit text-right">Q ${price.toFixed(2)}</div>

          <div class="cart-item-subtotal text-right">Q ${importe.toFixed(2)}</div>

          <div class="cart-item-right">
            <button onclick="removeFromCart('${item.id}')" class="cart-remove-btn" title="Quitar">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </div>
      `;
    });
  }

  const countEl = document.getElementById('cart-items-count');
  const subtotalEl = document.getElementById('cart-subtotal');
  const totalEl = document.getElementById('cart-total');

  if (countEl) countEl.textContent = `${totalArticulos}`;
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
  if (ADMIN_TABS.includes(tabId) && !adminUnlocked) {
    window.openAdminGate(tabId);
    return;
  }

  document.querySelectorAll('main').forEach(el => el.classList.add('hidden'));
  document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));

  const isAdminTab = ADMIN_TABS.includes(tabId);
  setAdminSubnavVisible(isAdminTab);

  const targetView = document.getElementById(`view-${tabId}`);
  const targetBtn = document.getElementById(`btn-${tabId}`);
  const adminNavBtn = document.getElementById('btn-admin');

  if (targetView) targetView.classList.remove('hidden');
  if (targetBtn) targetBtn.classList.add('active');
  if (isAdminTab && adminNavBtn) adminNavBtn.classList.add('active');

  if (tabId === 'cash') updateCashCutView();
  if (tabId === 'sales') cargarHistorialVentas();
  if (tabId === 'credits') cargarCreditosPendientes();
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
  const modal = document.getElementById('modal-custom');
  if (modal) {
    modal.classList.remove('hidden');
    return;
  }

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

window.closeCustomItemModal = function() {
  const modal = document.getElementById('modal-custom');
  if (modal) modal.classList.add('hidden');
};

window.addCustomItem = function() {
  const nameEl = document.getElementById('custom-name');
  const priceEl = document.getElementById('custom-price');
  const nombre = (nameEl?.value || '').trim();
  const precio = parseFloat(priceEl?.value);

  if (!nombre || isNaN(precio) || precio <= 0) {
    alert("Ingresa una descripción y un precio válido.");
    return;
  }

  cart.push({
    id: 'custom_' + Date.now(),
    name: nombre,
    price: precio,
    cost_price: 0,
    stock: 9999,
    quantity: 1
  });

  if (priceEl) priceEl.value = '';
  saveCartState();
  renderCart();
  closeCustomItemModal();
};

// ==========================================
// RESOLUCIÓN AUTOMÁTICA DE customer_id
// ==========================================
async function resolveCustomerIdAutomatic(customerName = '') {
  const cleanName = String(customerName || '').trim();

  if (cleanName) {
    const { data: existingCredit } = await supabaseClient
      .from('credit_sales')
      .select('customer_id')
      .ilike('customer_name', cleanName)
      .not('customer_id', 'is', null)
      .order('id', { ascending: true })
      .limit(1);

    if (existingCredit && existingCredit.length > 0 && existingCredit[0].customer_id != null) {
      return Number(existingCredit[0].customer_id);
    }

    const { data: existingSale } = await supabaseClient
      .from('sales')
      .select('customer_id')
      .ilike('payment_method', `%${cleanName}%`)
      .not('customer_id', 'is', null)
      .order('id', { ascending: true })
      .limit(1);

    if (existingSale && existingSale.length > 0 && existingSale[0].customer_id != null) {
      return Number(existingSale[0].customer_id);
    }
  }

  const [{ data: maxCredit }, { data: maxSales }] = await Promise.all([
    supabaseClient
      .from('credit_sales')
      .select('customer_id')
      .not('customer_id', 'is', null)
      .order('customer_id', { ascending: false })
      .limit(1),
    supabaseClient
      .from('sales')
      .select('customer_id')
      .not('customer_id', 'is', null)
      .order('customer_id', { ascending: false })
      .limit(1)
  ]);

  const topCredit = maxCredit && maxCredit[0] ? Number(maxCredit[0].customer_id || 0) : 0;
  const topSales = maxSales && maxSales[0] ? Number(maxSales[0].customer_id || 0) : 0;

  return Math.max(topCredit, topSales) + 1;
}

// ==========================================
// COBRO (EFECTIVO, DIGITAL, MIXTO, CRÉDITO)
// ==========================================
window.togglePaymentMethodFields = function() {
  const methodEl = document.getElementById('pay-method-select');
  const normalCustomerBox = document.getElementById('normal-customer-box');
  const creditBox = document.getElementById('credit-fields');
  const digitalBox = document.getElementById('digital-fields');
  const cashBox = document.getElementById('cash-payment-fields');
  const remainingRow = document.getElementById('cash-remaining-row');
  const digitalAmtInput = document.getElementById('digital-amount-input');
  const payInput = document.getElementById('pay-amount-input');
  const changeText = document.getElementById('pay-change-text');
  if (!methodEl) return;

  const mode = methodEl.value;
  const isCredit = mode === 'credit';
  const isDigitalOnly = mode === 'digital';
  const isMixed = mode === 'mixed';
  const usesDigital = isDigitalOnly || isMixed;

  const total = parseFloat((document.getElementById('modal-total-pay')?.textContent || '0').replace(/[^0-9.]/g, '')) || 0;

  if (normalCustomerBox) normalCustomerBox.classList.toggle('hidden', isCredit || Boolean(activeCreditPayment));
  if (creditBox) creditBox.classList.toggle('hidden', !isCredit);
  if (digitalBox) digitalBox.classList.toggle('hidden', !usesDigital);
  if (cashBox) cashBox.classList.toggle('hidden', isCredit || isDigitalOnly);
  if (remainingRow) remainingRow.classList.toggle('hidden', !isMixed);

  if (digitalAmtInput) {
    if (isDigitalOnly) {
      digitalAmtInput.value = total.toFixed(2);
      digitalAmtInput.setAttribute('readonly', 'true');
    } else {
      digitalAmtInput.removeAttribute('readonly');
      if (isMixed && digitalAmtInput.value === total.toFixed(2)) {
        digitalAmtInput.value = '';
      }
    }
  }

  if (payInput) payInput.value = '';
  if (changeText) changeText.textContent = 'Q 0.00';

  recalcularCobroModal();
};

function recalcularCobroModal() {
  const methodEl = document.getElementById('pay-method-select');
  const totalPayElement = document.getElementById('modal-total-pay');
  const digitalAmtInput = document.getElementById('digital-amount-input');
  const remainingText = document.getElementById('cash-remaining-text');
  const payInput = document.getElementById('pay-amount-input');
  const changeText = document.getElementById('pay-change-text');
  if (!methodEl || !totalPayElement) return;

  const mode = methodEl.value;
  const total = parseFloat(totalPayElement.textContent.replace(/[^0-9.]/g, '')) || 0;

  if (mode === 'credit') {
    if (remainingText) remainingText.textContent = 'Q 0.00';
    if (changeText) changeText.textContent = 'Q 0.00';
    return;
  }

  if (mode === 'digital') {
    if (digitalAmtInput) digitalAmtInput.value = total.toFixed(2);
    if (remainingText) remainingText.textContent = 'Q 0.00';
    if (changeText) changeText.textContent = 'Q 0.00';
    return;
  }

  const digitalPaid = mode === 'mixed' ? (parseFloat(digitalAmtInput?.value) || 0) : 0;
  const cashNeeded = Math.max(0, total - digitalPaid);
  const cashReceived = parseFloat(payInput?.value) || 0;
  const change = cashReceived - cashNeeded;

  if (remainingText) remainingText.textContent = `Q ${cashNeeded.toFixed(2)}`;
  if (changeText) changeText.textContent = `Q ${change >= 0 ? change.toFixed(2) : '0.00'}`;
}

document.addEventListener('input', (e) => {
  if (!e.target) return;
  if (e.target.id === 'pay-amount-input' || e.target.id === 'digital-amount-input') {
    recalcularCobroModal();
  }
});

function resetPaymentModalFields(titleText, totalAmount, defaultMethod = 'cash') {
  const modalPayment = document.getElementById('modal-payment');
  const titleEl = modalPayment?.querySelector('.modal-title');
  const totalPayElement = document.getElementById('modal-total-pay');
  const payInput = document.getElementById('pay-amount-input');
  const changeText = document.getElementById('pay-change-text');
  const methodSelect = document.getElementById('pay-method-select');
  const normalNameInput = document.getElementById('normal-customer-name');
  const creditNameInput = document.getElementById('credit-customer-name');
  const creditPhoneInput = document.getElementById('credit-customer-phone');
  const digitalAmtInput = document.getElementById('digital-amount-input');
  const txInput = document.getElementById('digital-tx-ref');

  if (titleEl) titleEl.textContent = titleText;
  if (totalPayElement) totalPayElement.textContent = `Q ${Number(totalAmount || 0).toFixed(2)}`;
  if (payInput) payInput.value = '';
  if (changeText) changeText.textContent = 'Q 0.00';
  if (methodSelect) methodSelect.value = defaultMethod;
  if (normalNameInput) normalNameInput.value = '';
  if (creditNameInput) creditNameInput.value = '';
  if (creditPhoneInput) creditPhoneInput.value = '';
  if (digitalAmtInput) digitalAmtInput.value = '';
  if (txInput) txInput.value = '';

  togglePaymentMethodFields();
  if (modalPayment) modalPayment.classList.remove('hidden');
}

window.openPaymentModal = function() {
  if (cart.length === 0) {
    alert("El carrito está vacío.");
    return;
  }

  activeCreditPayment = null;
  const total = cart.reduce((sum, item) => sum + (Number(item.price || 0) * Number(item.quantity || 1)), 0);
  const defaultMethod = selectedPaymentMethod === 'credit' ? 'credit' : 'cash';
  resetPaymentModalFields('Completar Cobro', total, defaultMethod);
};

window.closePaymentModal = function() {
  activeCreditPayment = null;
  const modalPayment = document.getElementById('modal-payment');
  const titleEl = modalPayment?.querySelector('.modal-title');
  if (titleEl) titleEl.textContent = 'Completar Cobro';
  if (modalPayment) modalPayment.classList.add('hidden');
};

window.processSale = async function() {
  const isCreditAbono = Boolean(activeCreditPayment);
  if (!isCreditAbono && cart.length === 0) return;

  const methodSelect = document.getElementById('pay-method-select');
  const paymentType = methodSelect ? methodSelect.value : 'cash';
  const isCredit = paymentType === 'credit';

  // ==========================================
  // 1. PAGO A CUENTA / ABONO DE CRÉDITO
  // ==========================================
  if (isCreditAbono) {
    if (isCredit) {
      alert("Selecciona Efectivo, Tarjeta / Transf. o Mixto para registrar el pago a cuenta de crédito.");
      return;
    }

    const maxSaldo = Number(activeCreditPayment.maxBalance || 0);
    const payInput = document.getElementById('pay-amount-input');
    const digitalInput = document.getElementById('digital-amount-input');
    const txInput = document.getElementById('digital-tx-ref');
    const transactionRef = (txInput?.value || '').trim();

    let abonoMonto = 0;
    let pagoRecibido = 0;
    let cambio = 0;
    let metodoLabel = 'Efectivo';

    if (paymentType === 'digital') {
      if (!transactionRef) {
        alert("Ingresa el número de transacción o voucher.");
        return;
      }
      const rawDig = (digitalInput && digitalInput.value !== '') ? parseFloat(digitalInput.value) : maxSaldo;
      abonoMonto = Number(rawDig);
      pagoRecibido = abonoMonto;
      cambio = 0;
      metodoLabel = `Tarjeta / Transf. #${transactionRef}`;
    } else if (paymentType === 'mixed') {
      const digPart = parseFloat(digitalInput?.value) || 0;
      const cashPart = parseFloat(payInput?.value) || 0;
      if (!transactionRef) {
        alert("Ingresa el número de transacción o voucher.");
        return;
      }
      abonoMonto = Number((digPart + cashPart).toFixed(2));
      pagoRecibido = abonoMonto;
      cambio = 0;
      metodoLabel = `Mixto (Tarj/Transf Q ${digPart.toFixed(2)} #${transactionRef} + Efec Q ${cashPart.toFixed(2)})`;
    } else {
      const rawCash = (payInput && payInput.value !== '') ? parseFloat(payInput.value) : maxSaldo;
      abonoMonto = Number(rawCash);
      pagoRecibido = abonoMonto;
      cambio = 0;
      metodoLabel = 'Efectivo';
    }

    if (isNaN(abonoMonto) || abonoMonto <= 0) {
      alert("Ingresa un monto de abono mayor a Q 0.00.");
      return;
    }

    if (abonoMonto > maxSaldo + 0.009) {
      alert(`El abono no puede ser mayor al saldo pendiente (Q ${maxSaldo.toFixed(2)}).`);
      return;
    }

    const { data: { user } } = await supabaseClient.auth.getUser();
    const userEmail = user ? user.email : 'desconocido';

    const { data: cred, error: fetchErr } = await supabaseClient
      .from('credit_sales')
      .select('*')
      .eq('id', activeCreditPayment.creditId)
      .maybeSingle();

    if (fetchErr || !cred) {
      alert("No se encontró el registro de crédito.");
      return;
    }

    const resolvedCustomerId = cred.customer_id || activeCreditPayment.customerId || await resolveCustomerIdAutomatic(activeCreditPayment.customerName);
    const eraDevuelto = String(cred.status || '').toLowerCase().trim() === 'devuelto';
    const baseAbonado = eraDevuelto ? 0 : Number(cred.paid_amount || 0);
    const nuevoAbonado = Number((baseAbonado + abonoMonto).toFixed(2));
    const nuevoSaldo = Math.max(0, Number((Number(cred.total_amount || 0) - nuevoAbonado).toFixed(2)));
    const quedaPagado = nuevoSaldo <= 0.009;

    const abonoItems = [{
      id: 'credit_payment_' + Date.now(),
      name: `Pago a cuenta de crédito - ${activeCreditPayment.customerName}${activeCreditPayment.saleId ? ` (Venta #${activeCreditPayment.saleId})` : ''}`,
      price: abonoMonto,
      cost_price: 0,
      quantity: 1
    }];

    const abonoPayload = {
      total: abonoMonto,
      payment_method: `${metodoLabel} — Pago a cuenta de crédito (${activeCreditPayment.customerName})`,
      items: abonoItems,
      user_email: userEmail,
      customer_id: resolvedCustomerId
    };

    if (transactionRef) {
      abonoPayload.transaction_ref = transactionRef;
    }

    const { data: insertedAbono, error: abonoError } = await supabaseClient
      .from('sales')
      .insert([abonoPayload])
      .select();

    if (abonoError) {
      alert("Hubo un error al registrar el ingreso en caja: " + abonoError.message);
      return;
    }

    if (quedaPagado) {
      const { error: delCredErr } = await supabaseClient
        .from('credit_sales')
        .delete()
        .eq('id', activeCreditPayment.creditId);

      if (delCredErr) {
        alert("El pago se registró, pero hubo un error al eliminar el crédito liquidado: " + delCredErr.message);
        return;
      }
    } else {
      const { error: updErr } = await supabaseClient
        .from('credit_sales')
        .update({
          customer_id: resolvedCustomerId,
          paid_amount: nuevoAbonado,
          status: 'pendiente',
          paid_at: null
        })
        .eq('id', activeCreditPayment.creditId);

      if (updErr) {
        alert("Error al actualizar el crédito: " + updErr.message);
        return;
      }
    }

    const abonoSaleId = insertedAbono && insertedAbono[0] ? insertedAbono[0].id : Math.floor(1000 + Math.random() * 9000);
    const saleDetails = {
      id: abonoSaleId,
      customerId: resolvedCustomerId,
      fecha: new Date().toLocaleString('es-GT'),
      items: abonoItems,
      total: abonoMonto,
      pago: pagoRecibido,
      cambio,
      esCredito: false,
      cliente: activeCreditPayment.customerName,
      transaccion: transactionRef
    };

    activeCreditPayment = null;
    closePaymentModal();
    await cargarCreditosPendientes();
    await cargarHistorialVentas();
    await updateCashCutView();
    renderAndShowTicket(saleDetails);
    return;
  }

  // ==========================================
  // 2. VENTA NORMAL O VENTA A CRÉDITO DESDE CARRITO
  // ==========================================
  const subtotal = cart.reduce((acc, item) => acc + (Number(item.price) * Number(item.quantity)), 0);
  const taxRate = typeof getTaxRate === 'function' ? getTaxRate() : 0;
  const taxAmount = Number((subtotal * (taxRate / 100)).toFixed(2));
  const total = Number((subtotal + taxAmount).toFixed(2));

  let customerName = '';
  let customerPhone = '';
  let resolvedCustomerId = null;

  if (isCredit) {
    customerName = (document.getElementById('credit-customer-name')?.value || '').trim();
    customerPhone = (document.getElementById('credit-customer-phone')?.value || '').trim();

    if (!customerName) {
      alert("Ingresa el nombre del cliente para la venta a crédito.");
      return;
    }

    resolvedCustomerId = await resolveCustomerIdAutomatic(customerName);
  } else {
    customerName = (document.getElementById('normal-customer-name')?.value || '').trim();
    if (customerName) {
      resolvedCustomerId = await resolveCustomerIdAutomatic(customerName);
    }
  }

  const payInput = document.getElementById('pay-amount-input');
  const digitalInput = document.getElementById('digital-amount-input');
  const txInput = document.getElementById('digital-tx-ref');
  const transactionRef = (txInput?.value || '').trim();

  let pagoRecibido = total;
  let cambio = 0;
  let paymentMethodLabel = 'Efectivo';

  if (isCredit) {
    paymentMethodLabel = `Crédito (${customerName})`;
    pagoRecibido = 0;
    cambio = 0;
  } else if (paymentType === 'digital') {
    if (!transactionRef) {
      alert("Ingresa el número de transacción o voucher.");
      return;
    }
    const digMonto = digitalInput && digitalInput.value !== '' ? parseFloat(digitalInput.value) : total;
    if (isNaN(digMonto) || digMonto < total - 0.009) {
      alert("El monto digital es menor al total a pagar.");
      return;
    }
    pagoRecibido = digMonto;
    cambio = 0;
    paymentMethodLabel = `Tarjeta / Transf. #${transactionRef}`;
  } else if (paymentType === 'mixed') {
    const digPart = parseFloat(digitalInput?.value) || 0;
    const cashPart = parseFloat(payInput?.value) || 0;
    if (!transactionRef) {
      alert("Ingresa el número de transacción o voucher.");
      return;
    }
    const sumaMixta = Number((digPart + cashPart).toFixed(2));
    if (sumaMixta < total - 0.009) {
      alert("La suma del pago mixto es menor al total a pagar.");
      return;
    }
    pagoRecibido = sumaMixta;
    cambio = Math.max(0, Number((sumaMixta - total).toFixed(2)));
    paymentMethodLabel = `Mixto (Tarj/Transf Q ${digPart.toFixed(2)} #${transactionRef} + Efec Q ${cashPart.toFixed(2)})`;
  } else {
    const cashMonto = payInput && payInput.value !== '' ? parseFloat(payInput.value) : total;
    if (isNaN(cashMonto) || cashMonto < total - 0.009) {
      alert("El efectivo ingresado es menor al total a pagar.");
      return;
    }
    pagoRecibido = cashMonto;
    cambio = Math.max(0, Number((cashMonto - total).toFixed(2)));
    paymentMethodLabel = 'Efectivo';
  }

  // Descontar inventario de productos normales
  for (const item of cart) {
    const rawId = item && item.id != null ? String(item.id) : '';
    if (!rawId || rawId.startsWith('custom_') || rawId.startsWith('credit_payment_')) continue;
    if (!/^\d+$/.test(rawId)) continue;

    const numericId = Number(rawId);
    const { data: prodData } = await supabaseClient
      .from('products')
      .select('stock')
      .eq('id', numericId)
      .maybeSingle();

    if (prodData) {
      const nuevoStock = Math.max(0, Number(prodData.stock || 0) - Number(item.quantity || 1));
      await supabaseClient
        .from('products')
        .update({ stock: nuevoStock })
        .eq('id', numericId);
    }
  }

  const { data: { user } } = await supabaseClient.auth.getUser();
  const userEmail = user ? user.email : 'desconocido';

  const itemsSnapshot = cart.map(i => ({
    id: i.id,
    name: i.name,
    price: Number(i.price),
    cost_price: Number(i.cost_price || 0),
    quantity: Number(i.quantity)
  }));

  const salePayload = {
    total: total,
    payment_method: paymentMethodLabel,
    items: itemsSnapshot,
    user_email: userEmail,
    customer_id: resolvedCustomerId
  };

  if (transactionRef) {
    salePayload.transaction_ref = transactionRef;
  }

  const { data: insertedSale, error: saleError } = await supabaseClient
    .from('sales')
    .insert([salePayload])
    .select();

  if (saleError) {
    alert("Error al guardar la venta: " + saleError.message);
    return;
  }

  const createdSaleId = insertedSale && insertedSale[0] ? insertedSale[0].id : null;

  if (isCredit) {
    const { error: creditInsertErr } = await supabaseClient
      .from('credit_sales')
      .insert([{
        sale_id: createdSaleId,
        customer_id: resolvedCustomerId,
        customer_name: customerName,
        customer_phone: customerPhone || null,
        total_amount: total,
        paid_amount: 0,
        status: 'pendiente'
      }]);

    if (creditInsertErr) {
      alert("La venta se guardó, pero hubo un error al crear el crédito: " + creditInsertErr.message);
    }
  }

  const saleDetails = {
    id: createdSaleId || Math.floor(1000 + Math.random() * 9000),
    customerId: resolvedCustomerId,
    fecha: new Date().toLocaleString('es-GT'),
    items: itemsSnapshot,
    total: total,
    pago: pagoRecibido,
    cambio: cambio,
    esCredito: isCredit,
    cliente: customerName || 'Consumidor Final',
    transaccion: transactionRef
  };

  cart = [];
  if (typeof renderCart === 'function') renderCart();
  closePaymentModal();

  await loadProductsFromSupabase();
  await cargarHistorialVentas();
  await cargarCreditosPendientes();
  await updateCashCutView();
  renderAndShowTicket(saleDetails);
};

// ==========================================
// HISTORIAL DE VENTAS (SOLO DÍA EN CURSO POR DEFECTO)
// ==========================================
async function cargarHistorialVentas() {
  const tbody = document.getElementById('sales-table-body');
  const totalDayEl = document.getElementById('sales-total-day');
  if (!tbody) return;

  const { data: ventas, error } = await supabaseClient
    .from('sales')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    tbody.innerHTML = `<tr><td colspan="7" class="ticket-center">Error al cargar el historial.</td></tr>`;
    if (totalDayEl) totalDayEl.textContent = 'Q 0.00';
    return;
  }

  allSalesCache = ventas || [];
  applySalesFilters();
}

window.applySalesFilters = function() {
  const query = (document.getElementById('sales-search-input')?.value || '').toLowerCase().trim();
  const dateVal = document.getElementById('sales-date-filter')?.value || '';
  const methodVal = document.getElementById('sales-method-filter')?.value || 'all';
  const targetDate = dateVal || getLocalDateKey();

  const filtradas = allSalesCache.filter(venta => {
    if (getLocalDateKey(venta.created_at) !== targetDate) return false;

    const metodoRaw = String(venta.payment_method || 'cash').toLowerCase();
    const isAbonoCobrado = metodoRaw.includes('abono') || metodoRaw.includes('pago a cuenta') || metodoRaw.includes('cobro crédito') || metodoRaw.includes('cobro credito');
    const isCredit = !isAbonoCobrado && isCreditSale(metodoRaw);
    const isCash = !isCredit && !metodoRaw.includes('mixto') && (metodoRaw.includes('efectivo') || metodoRaw === 'cash');
    if (methodVal === 'cash' && !isCash) return false;
    if (methodVal === 'digital' && (isCash || isCredit)) return false;
    if (methodVal === 'credit' && !isCredit) return false;

    if (query !== '') {
      let itemsArray = venta.items;
      if (typeof itemsArray === 'string') {
        try { itemsArray = JSON.parse(itemsArray); } catch (e) { itemsArray = []; }
      }
      const itemsText = Array.isArray(itemsArray)
        ? itemsArray.map(p => p.name || '').join(' ').toLowerCase()
        : '';

      const idMatch = String(venta.id || '').toLowerCase().includes(query);
      const customerIdMatch = String(venta.customer_id || '').toLowerCase().includes(query);
      const cashierMatch = String(venta.user_email || 'general').toLowerCase().includes(query);
      const methodMatch = metodoRaw.includes(query);
      const txMatch = String(venta.transaction_ref || '').toLowerCase().includes(query);
      const itemsMatch = itemsText.includes(query);

      if (!idMatch && !customerIdMatch && !cashierMatch && !methodMatch && !txMatch && !itemsMatch) return false;
    }

    return true;
  });

  renderSalesTable(filtradas);
};

window.resetSalesFilters = function() {
  const searchEl = document.getElementById('sales-search-input');
  const dateEl = document.getElementById('sales-date-filter');
  const methodEl = document.getElementById('sales-method-filter');

  if (searchEl) searchEl.value = '';
  if (dateEl) dateEl.value = '';
  if (methodEl) methodEl.value = 'all';

  window.applySalesFilters();
};

function renderSalesTable(ventas) {
  const tbody = document.getElementById('sales-table-body');
  const totalDayEl = document.getElementById('sales-total-day');
  if (!tbody) return;

  if (!ventas || ventas.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="ticket-center">No hay ventas registradas para esta fecha.</td></tr>`;
    if (totalDayEl) totalDayEl.textContent = 'Q 0.00';
    return;
  }

  const ventasAgrupadas = {};
  let totalFiltrado = 0;

  ventas.forEach(venta => {
    const monto = Number(venta.total || 0);
    totalFiltrado += monto;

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

  if (totalDayEl) {
    totalDayEl.textContent = `Q ${totalFiltrado.toFixed(2)}`;
  }

  let html = '';

  Object.values(ventasAgrupadas).forEach(grupo => {
    html += `
      <tr class="sales-group-row">
        <td colspan="7">
          <div class="sales-date-banner">
            <span class="sales-date-label">Fecha: ${grupo.fecha}</span>
            <span class="sales-day-total">Total Día: Q ${grupo.totalDia.toFixed(2)}</span>
          </div>
        </td>
      </tr>
    `;

    grupo.ventasDelDia.forEach(venta => {
      const fechaObj = new Date(venta.created_at);
      const horaStr = fechaObj.toLocaleTimeString('es-GT', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      }).replace(/\s+/g, '\u00A0');

      let itemsArray = venta.items;
      if (typeof itemsArray === 'string') {
        try { itemsArray = JSON.parse(itemsArray); } catch (e) { itemsArray = []; }
      }

      const itemsList = Array.isArray(itemsArray) ? itemsArray : [];
      const resumenItems = itemsList.length > 0
        ? itemsList.map(i => `${i.name || 'Ítem'} (${i.quantity || 1})`).join(', ')
        : 'Sin ítems';

      const cajeroStr = String(venta.user_email || 'general');
      const clienteStr = venta.customer_id ? `CLI #${venta.customer_id}` : '';
      const metodoStr = String(venta.payment_method || 'Efectivo');
      const monto = Number(venta.total || 0);
      const encodedVenta = encodeURIComponent(JSON.stringify(venta));

      html += `
        <tr>
          <td class="sales-nowrap" style="font-weight: 700; color: inherit;">#${venta.id}</td>
          <td class="sales-nowrap" style="color: inherit; opacity: 0.75; font-size: 12px;">${horaStr}</td>
          <td>
            <div class="sales-cashier-box" title="${cajeroStr}${clienteStr ? ` · ${clienteStr}` : ''}">
              <span class="sales-cashier-badge">${cajeroStr}</span>
              ${clienteStr ? `<span class="sales-client-pill">${clienteStr}</span>` : ''}
            </div>
          </td>
          <td>
            <span class="sales-method-pill">${metodoStr}</span>
          </td>
          <td>
            <div class="sales-items-summary" title="${resumenItems}">${resumenItems}</div>
          </td>
          <td class="sales-total-cell">Q ${monto.toFixed(2)}</td>
          <td>
            <div class="sales-actions-group">
              <button class="btn-icon" onclick="reimprimirTicket('${encodedVenta}')" title="Reimprimir ticket">
                <i class="fa-solid fa-print"></i>
              </button>
              <button class="btn-dev" onclick="procesarDevolucion(${venta.id})" title="Devolver venta">
                <i class="fa-solid fa-rotate-left"></i> Dev.
              </button>
            </div>
          </td>
        </tr>
      `;
    });
  });

  tbody.innerHTML = html;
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

  const customerLine = sale.cliente
    ? `<div><strong>CLIENTE:</strong> ${sale.cliente}</div>`
    : '';

  const customerIdLine = sale.customerId
    ? `<div><strong>ID CLIENTE:</strong> #${sale.customerId}</div>`
    : '';

  const txLine = sale.transaccion
    ? `<div><strong>TRANSACCIÓN:</strong> #${sale.transaccion}</div>`
    : '';

  ticketContent.innerHTML = `
    <div class="ticket-center">
      <div><strong>MINIMARKET</strong></div>
      <div>${sale.fecha}</div>
      <div>Ticket #${sale.id}</div>
      ${customerIdLine}
      ${customerLine}
      ${txLine}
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

  const metodoStr = String(venta.payment_method || '');
  const esAbonoCobrado = metodoStr.toLowerCase().includes('abono') || metodoStr.toLowerCase().includes('pago a cuenta') || metodoStr.toLowerCase().includes('cobro crédito') || metodoStr.toLowerCase().includes('cobro credito');
  const esCredito = !esAbonoCobrado && isCreditSale(metodoStr);
  const matchCliente = metodoStr.match(/\(([^)]+)\)/);
  const matchTx = metodoStr.match(/#([^\s]+)/);

  renderAndShowTicket({
    id: venta.id,
    customerId: venta.customer_id || null,
    fecha: new Date(venta.created_at).toLocaleString('es-GT'),
    items: itemsArray,
    total: Number(venta.total || 0),
    pago: esCredito ? 0 : Number(venta.total || 0),
    cambio: 0,
    esCredito,
    cliente: matchCliente ? matchCliente[1] : '',
    transaccion: venta.transaction_ref || (matchTx ? matchTx[1] : '')
  });
};

window.procesarDevolucion = async function(ventaId) {
  if (!confirm(`¿Realizar devolución de la venta #${ventaId}?`)) return;

  const { data: ventaData, error: ventaErr } = await supabaseClient
    .from('sales')
    .select('*')
    .eq('id', ventaId)
    .maybeSingle();

  if (ventaErr || !ventaData) {
    alert("No se encontró la venta a devolver.");
    return;
  }

  let itemsArray = ventaData.items;
  if (typeof itemsArray === 'string') {
    try { itemsArray = JSON.parse(itemsArray); } catch (e) { itemsArray = []; }
  }

  // 1. Devolver stock al inventario (ignorando abonos o ítems libres)
  if (Array.isArray(itemsArray)) {
    for (const item of itemsArray) {
      const rawId = item && item.id != null ? String(item.id) : '';
      if (!rawId || rawId.startsWith('custom_') || rawId.startsWith('credit_payment_')) continue;
      if (!/^\d+$/.test(rawId)) continue;

      const numericId = Number(rawId);
      const { data: prodData, error: prodErr } = await supabaseClient
        .from('products')
        .select('stock')
        .eq('id', numericId)
        .maybeSingle();

      if (!prodErr && prodData) {
        const nuevoStock = Number(prodData.stock || 0) + Number(item.quantity || 1);
        await supabaseClient
          .from('products')
          .update({ stock: nuevoStock })
          .eq('id', numericId);
      }
    }
  }

  const metodoStr = String(ventaData.payment_method || '');
  const metodoLower = metodoStr.toLowerCase();
  const esAbonoCobrado =
    metodoLower.includes('abono') ||
    metodoLower.includes('pago a cuenta') ||
    metodoLower.includes('cobro crédito') ||
    metodoLower.includes('cobro credito');
  const esCreditoVenta = !esAbonoCobrado && isCreditSale(metodoStr);

  // Extraer nombre de cliente si viene entre paréntesis
  const matchesParentesis = [...metodoStr.matchAll(/\(([^)]+)\)/g)];
  const clienteNombre = matchesParentesis.length > 0
    ? matchesParentesis[matchesParentesis.length - 1][1].trim()
    : 'Cliente';
  const montoDevuelto = Number(ventaData.total || 0);
  const resolvedCustId = ventaData.customer_id || (clienteNombre && clienteNombre !== 'Cliente'
    ? await resolveCustomerIdAutomatic(clienteNombre)
    : null);

  // 2A. Si se devuelve un PAGO A CUENTA DE CRÉDITO, devolver el crédito al panel de Créditos
  if (esAbonoCobrado) {
    const itemsText = Array.isArray(itemsArray)
      ? itemsArray.map(i => i.name || '').join(' ')
      : '';
    const matchVentaRef = itemsText.match(/Venta #(\d+)/i);
    const ventaOriginalId = matchVentaRef ? Number(matchVentaRef[1]) : null;

    let creditRow = null;

    if (ventaOriginalId) {
      const { data: byOrigSale } = await supabaseClient
        .from('credit_sales')
        .select('*')
        .eq('sale_id', ventaOriginalId)
        .order('id', { ascending: false })
        .limit(1);
      if (byOrigSale && byOrigSale.length > 0) creditRow = byOrigSale[0];
    }

    if (!creditRow && resolvedCustId) {
      const { data: byCust } = await supabaseClient
        .from('credit_sales')
        .select('*')
        .eq('customer_id', resolvedCustId)
        .order('id', { ascending: false })
        .limit(1);
      if (byCust && byCust.length > 0) creditRow = byCust[0];
    }

    if (!creditRow && clienteNombre && clienteNombre !== 'Cliente') {
      const { data: byName } = await supabaseClient
        .from('credit_sales')
        .select('*')
        .ilike('customer_name', clienteNombre)
        .order('id', { ascending: false })
        .limit(1);
      if (byName && byName.length > 0) creditRow = byName[0];
    }

    if (creditRow) {
      const totalCredito = Math.max(Number(creditRow.total_amount || 0), montoDevuelto);
      const abonadoActual = Number(creditRow.paid_amount || 0);
      const nuevoAbonado = Math.max(0, abonadoActual - montoDevuelto);

      const { error: updErr } = await supabaseClient
        .from('credit_sales')
        .update({
          total_amount: totalCredito,
          paid_amount: nuevoAbonado,
          status: nuevoAbonado > 0 ? 'pendiente' : 'devuelto',
          paid_at: null
        })
        .eq('id', creditRow.id);

      if (updErr) {
        alert("No se pudo restaurar el crédito en el panel: " + updErr.message);
        return;
      }
    } else {
      const { error: insErr } = await supabaseClient
        .from('credit_sales')
        .insert([{
          sale_id: ventaOriginalId,
          customer_id: resolvedCustId,
          customer_name: clienteNombre,
          customer_phone: null,
          total_amount: montoDevuelto,
          paid_amount: 0,
          status: 'devuelto'
        }]);

      if (insErr) {
        alert("No se pudo reinsertar el crédito en el panel: " + insErr.message);
        return;
      }
    }
  }

  // 2B. Si es una VENTA A CRÉDITO normal devuelta, marcarla o reinsertarla como devuelta
  if (esCreditoVenta) {
    let creditRow = null;

    const { data: bySaleId } = await supabaseClient
      .from('credit_sales')
      .select('*')
      .eq('sale_id', ventaData.id)
      .order('id', { ascending: false })
      .limit(1);

    if (bySaleId && bySaleId.length > 0) {
      creditRow = bySaleId[0];
    } else if (resolvedCustId) {
      const { data: byCust } = await supabaseClient
        .from('credit_sales')
        .select('*')
        .eq('customer_id', resolvedCustId)
        .order('id', { ascending: false })
        .limit(1);

      if (byCust && byCust.length > 0) {
        creditRow = byCust[0];
      }
    }

    if (creditRow) {
      const { error: creditUpdErr } = await supabaseClient
        .from('credit_sales')
        .update({
          sale_id: creditRow.sale_id || ventaData.id,
          customer_id: creditRow.customer_id || resolvedCustId,
          customer_name: creditRow.customer_name || clienteNombre,
          total_amount: montoDevuelto,
          paid_amount: 0,
          status: 'devuelto',
          paid_at: null
        })
        .eq('id', creditRow.id);

      if (creditUpdErr) {
        alert("No se pudo actualizar el crédito en Supabase: " + creditUpdErr.message);
        return;
      }
    } else {
      const { error: reInsertErr } = await supabaseClient
        .from('credit_sales')
        .insert([{
          sale_id: ventaData.id,
          customer_id: resolvedCustId,
          customer_name: clienteNombre,
          customer_phone: null,
          total_amount: montoDevuelto,
          paid_amount: 0,
          status: 'devuelto'
        }]);

      if (reInsertErr) {
        alert("No se pudo reinsertar el crédito devuelto en Supabase: " + reInsertErr.message);
        return;
      }
    }
  }

  // 3. Eliminar el registro devuelto del historial de ventas
  const { error: delSaleErr } = await supabaseClient
    .from('sales')
    .delete()
    .eq('id', ventaId);

  if (delSaleErr) {
    alert("Error al eliminar la venta del historial: " + delSaleErr.message);
    return;
  }

  await loadProductsFromSupabase();
  await cargarHistorialVentas();
  await cargarCreditosPendientes();
  await updateCashCutView();
};

// ==========================================
// GESTIÓN DE CRÉDITOS PENDIENTES Y PAGOS
// ==========================================
async function cargarCreditosPendientes() {
  const tbody = document.getElementById('credits-table-body');
  const totalPendingEl = document.getElementById('credits-total-pending');
  if (!tbody) return;

  const { data: creditos, error } = await supabaseClient
    .from('credit_sales')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error("Error al cargar créditos:", error);
    tbody.innerHTML = `<tr><td colspan="8" class="ticket-center">Error al cargar los créditos.</td></tr>`;
    if (totalPendingEl) totalPendingEl.textContent = 'Q 0.00';
    return;
  }

  // Eliminar de credit_sales los créditos ya liquidados (conservando al cliente en ventas/historial)
  const liquidados = (creditos || []).filter(cred => {
    const total = Number(cred.total_amount || 0);
    const estadoRaw = String(cred.status || '').toLowerCase().trim();
    const abonado = estadoRaw === 'devuelto' ? 0 : Number(cred.paid_amount || 0);
    return estadoRaw !== 'devuelto' && (estadoRaw === 'pagado' || (total > 0 && abonado >= total - 0.009));
  });

  let activos = creditos || [];
  if (liquidados.length > 0) {
    const idsLiquidados = liquidados.map(c => c.id);
    await supabaseClient.from('credit_sales').delete().in('id', idsLiquidados);
    activos = activos.filter(c => !idsLiquidados.includes(c.id));
  }

  allCreditsCache = activos;
  applyCreditsFilters();
}

window.applyCreditsFilters = function() {
  const query = (document.getElementById('credits-search-input')?.value || '').toLowerCase().trim();

  if (!query) {
    renderCreditsTable(allCreditsCache);
    return;
  }

  const filtrados = allCreditsCache.filter(cred => {
    const customerIdMatch = String(cred.customer_id || '').toLowerCase().includes(query);
    const nameMatch = String(cred.customer_name || '').toLowerCase().includes(query);
    const phoneMatch = String(cred.customer_phone || '').toLowerCase().includes(query);
    const saleIdMatch = String(cred.sale_id || '').toLowerCase().includes(query);
    const creditIdMatch = String(cred.id || '').toLowerCase().includes(query);

    return customerIdMatch || nameMatch || phoneMatch || saleIdMatch || creditIdMatch;
  });

  renderCreditsTable(filtrados);
};

window.resetCreditsFilters = function() {
  const searchEl = document.getElementById('credits-search-input');
  if (searchEl) searchEl.value = '';
  renderCreditsTable(allCreditsCache);
};

function renderCreditsTable(creditos) {
  const tbody = document.getElementById('credits-table-body');
  const totalPendingEl = document.getElementById('credits-total-pending');
  if (!tbody) return;

  let sumaPendiente = 0;

  if (!creditos || creditos.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="ticket-center">No hay créditos que coincidan con la búsqueda.</td></tr>`;
    if (totalPendingEl) totalPendingEl.textContent = 'Q 0.00';
    return;
  }

  tbody.innerHTML = creditos.map(cred => {
    const total = Number(cred.total_amount || 0);
    const estadoRaw = String(cred.status || '').toLowerCase().trim();
    const esDevuelto = estadoRaw === 'devuelto';
    const abonado = esDevuelto ? 0 : Number(cred.paid_amount || 0);
    const saldo = esDevuelto ? total : Math.max(0, total - abonado);

    if (!esDevuelto) {
      sumaPendiente += saldo;
    }

    const encodedName = encodeURIComponent(cred.customer_name || 'Cliente');
    const saleRef = cred.sale_id || 'null';
    const custRef = cred.customer_id || 'null';

    let estadoBadge = '<span class="badge">Pendiente</span>';
    let accionHtml = '';

    if (esDevuelto) {
      estadoBadge = '<span class="badge">Devuelto</span>';
      accionHtml = total > 0
        ? `<button onclick="pagoACuentaCredito(${cred.id}, ${total}, '${encodedName}', ${saleRef}, ${custRef})" class="action-icon-btn" title="Pago a cuenta de crédito">
             <i class="fa-solid fa-coins"></i> Pago a cuenta de crédito
           </button>`
        : '<span class="badge">Devuelto</span>';
    } else {
      accionHtml = `
        <button onclick="pagoACuentaCredito(${cred.id}, ${saldo}, '${encodedName}', ${saleRef}, ${custRef})" class="action-icon-btn" title="Pago a cuenta de crédito">
          <i class="fa-solid fa-coins"></i> Pago a cuenta de crédito
        </button>
      `;
    }

    const clienteDisplay = cred.customer_id
      ? `${cred.customer_name} <span class="badge">#${cred.customer_id}</span>`
      : cred.customer_name;

    return `
      <tr>
        <td><strong>${clienteDisplay}</strong></td>
        <td>${cred.customer_phone || '—'}</td>
        <td>${cred.sale_id ? `#${cred.sale_id}` : '—'}</td>
        <td class="text-right">Q ${total.toFixed(2)}</td>
        <td class="text-right">Q ${abonado.toFixed(2)}</td>
        <td class="text-right"><strong>Q ${saldo.toFixed(2)}</strong></td>
        <td>${estadoBadge}</td>
        <td class="text-right">
          <div class="table-actions">
            ${accionHtml}
          </div>
        </td>
      </tr>
    `;
  }).join('');

  if (totalPendingEl) totalPendingEl.textContent = `Q ${sumaPendiente.toFixed(2)}`;
}

window.pagoACuentaCredito = function(creditId, saldoActual, customerName = '', saleId = null, customerId = null) {
  const saldo = Number(saldoActual || 0);
  if (saldo <= 0.009) {
    alert("Este crédito ya no tiene saldo pendiente.");
    return;
  }

  const decodedName = decodeURIComponent(customerName || 'Cliente');
  activeCreditPayment = {
    creditId,
    customerName: decodedName,
    customerId: customerId || null,
    saleId: saleId || null,
    maxBalance: saldo
  };

  resetPaymentModalFields(`Pago a cuenta de crédito — ${decodedName}`, saldo, 'cash');
};

// ==========================================
// CORTE DE CAJA
// ==========================================
function calcularTotalesCorte(ventas) {
  let cashTotal = 0;
  let digitalTotal = 0;
  let creditIssuedTotal = 0;
  let creditCollectedTotal = 0;

  (ventas || []).forEach(venta => {
    const monto = Number(venta.total || 0);
    const metodo = String(venta.payment_method || 'cash').toLowerCase();

    const esAbonoCobrado = metodo.includes('abono') || metodo.includes('pago a cuenta') || metodo.includes('cobro crédito') || metodo.includes('cobro credito');
    const esCreditoOtorgado = !esAbonoCobrado && isCreditSale(metodo);

    if (esCreditoOtorgado) {
      creditIssuedTotal += monto;
      return;
    }

    if (esAbonoCobrado) {
      creditCollectedTotal += monto;
    }

    if (metodo.includes('mixto')) {
      const matchDig = metodo.match(/tarj\/transf\s*q\s*([0-9]+(?:\.[0-9]+)?)/i);
      const matchEfec = metodo.match(/\+\s*efec\s*q\s*([0-9]+(?:\.[0-9]+)?)/i);
      const dig = matchDig ? parseFloat(matchDig[1]) : 0;
      const efec = matchEfec ? parseFloat(matchEfec[1]) : Math.max(0, monto - dig);
      digitalTotal += dig;
      cashTotal += efec;
    } else if (metodo.includes('efectivo') || metodo === 'cash') {
      cashTotal += monto;
    } else {
      digitalTotal += monto;
    }
  });

  return {
    cashTotal,
    digitalTotal,
    overallTotal: cashTotal + digitalTotal,
    creditIssuedTotal,
    creditCollectedTotal
  };
}

async function updateCashCutView() {
  const efectivoEl = document.getElementById('cash-sales-total');
  const tarjetaEl = document.getElementById('digital-sales-total');
  const totalEl = document.getElementById('overall-sales-total');

  const { data: ventas, error } = await supabaseClient
    .from('sales')
    .select('*')
    .is('closed_at', null);

  if (error) {
    console.error("Error al obtener ventas para el corte de caja:", error);
    return;
  }

  const { cashTotal, digitalTotal, overallTotal } = calcularTotalesCorte(ventas);

  if (efectivoEl) efectivoEl.textContent = `Q ${cashTotal.toFixed(2)}`;
  if (tarjetaEl) tarjetaEl.textContent = `Q ${digitalTotal.toFixed(2)}`;
  if (totalEl) totalEl.textContent = `Q ${overallTotal.toFixed(2)}`;
}

window.startNewDay = async function() {
  if (!confirm("¿Realizar el Corte de Caja y comenzar un NUEVO DÍA? Las ventas quedarán guardadas en el historial.")) return;

  try {
    const { data: ventasAbiertas, error: fetchError } = await supabaseClient
      .from('sales')
      .select('*')
      .is('closed_at', null);

    if (fetchError) {
      console.error("Error al consultar ventas abiertas:", fetchError);
      alert("Error al consultar las ventas abiertas: " + fetchError.message);
      return;
    }

    const { cashTotal, digitalTotal, overallTotal } = calcularTotalesCorte(ventasAbiertas);
    const { data: authData } = await supabaseClient.auth.getUser();
    const userEmail = authData?.user?.email || 'general';

    const { error: cutError } = await supabaseClient
      .from('cash_cuts')
      .insert([{
        cash_total: cashTotal,
        digital_total: digitalTotal,
        overall_total: overallTotal,
        sales_count: (ventasAbiertas || []).length,
        closed_by: userEmail
      }]);

    if (cutError) {
      console.error("Error al guardar en cash_cuts:", cutError);
      alert("Error al guardar en cash_cuts: " + cutError.message);
      return;
    }

    const { error: closeError } = await supabaseClient
      .from('sales')
      .update({ closed_at: true })
      .is('closed_at', null);

    if (closeError) {
      console.error("Error al cerrar ventas:", closeError);
      alert("Error al actualizar closed_at en sales: " + closeError.message);
      return;
    }

    const channel = supabaseClient.channel('corte-global-channel');
    await channel.subscribe();
    await channel.send({
      type: 'broadcast',
      event: 'trigger_corte',
      payload: { timestamp: Date.now() }
    });

    await supabaseClient.auth.signOut({ scope: 'global' });
    localStorage.clear();
    sessionStorage.clear();
    window.location.href = window.location.pathname;
  } catch (err) {
    console.error("Error inesperado en startNewDay:", err);
    alert("Error inesperado: " + (err.message || err));
  }
};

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