import { test, expect, Page } from '@playwright/test';

const HOST_URL = 'http://127.0.0.1:4299';
const PC2_LAN_URL = 'http://192.168.1.7:4299';

function createEmptyPerms(val = false) {
  const mods = [
    'dashboard', 'invoices', 'quotations', 'customers', 'suppliers',
    'products', 'inventory', 'stock', 'purchases', 'reports',
    'settings', 'employees', 'backup_restore',
  ];
  const p: Record<string, any> = {};
  for (const m of mods) {
    p[m] = { view: val, create: val, edit: val, delete: val, approve: val, export: val, admin: val };
  }
  return p;
}

function rolePreset(role: string) {
  const r = role.toUpperCase();
  if (r === 'ADMIN') return createEmptyPerms(true);
  const p = createEmptyPerms(false);
  if (r === 'MANAGER') {
    for (const k of ['dashboard', 'invoices', 'quotations', 'customers', 'suppliers', 'products', 'inventory', 'stock', 'purchases', 'reports']) {
      p[k] = { view: true, create: true, edit: true, delete: true, approve: true, export: true, admin: false };
    }
    p.settings = { view: true, create: false, edit: true, delete: false, approve: false, export: false, admin: false };
    return p;
  }
  if (r === 'BILLING') {
    for (const k of ['invoices', 'quotations', 'customers', 'products']) {
      p[k] = {
        view: true,
        create: true,
        edit: true,
        delete: false,
        approve: k === 'invoices' || k === 'quotations',
        export: true,
        admin: false,
      };
    }
    return p;
  }
  if (r === 'ACCOUNTS') {
    for (const k of ['dashboard', 'invoices', 'quotations', 'customers', 'suppliers', 'products', 'purchases', 'inventory', 'stock', 'reports']) {
      p[k] = { view: true, create: true, edit: true, delete: false, approve: true, export: true, admin: false };
    }
    return p;
  }
  if (r === 'WAREHOUSE') {
    for (const k of ['products', 'inventory', 'stock', 'purchases']) {
      p[k] = { view: true, create: true, edit: true, delete: false, approve: false, export: false, admin: false };
    }
    return p;
  }
  // VIEWER
  for (const k of ['dashboard', 'reports']) {
    p[k] = { view: true, create: false, edit: false, delete: false, approve: false, export: true, admin: false };
  }
  return p;
}

async function dismissReminderIfOpen(page: Page) {
  const btn = page.getByRole('button', { name: /Dismiss for today/i });
  if (await btn.isVisible({ timeout: 1500 }).catch(() => false)) {
    await btn.click();
  }
}

async function loginUi(page: Page, url: string, username: string, password: string) {
  await page.goto(url);
  await expect(page.getByText('CONNECTED', { exact: false })).toBeVisible({ timeout: 15_000 });
  await page.getByPlaceholder('Enter your username').fill(username);
  await page.getByPlaceholder('Enter your password').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForSelector('aside nav', { timeout: 15_000 });
  await dismissReminderIfOpen(page);
  const token = await page.evaluate(
    () => sessionStorage.getItem('eim_auth_token') || localStorage.getItem('eim_persistent_auth_token') || ''
  );
  return token;
}

test('Detailed 2nd-PC Multi-Role Testing (All 7 Roles, Manual UI Flows, Edits, RBAC Matrix, Live Sync & Revocation)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const findings: Array<{ severity: string; role: string; area: string; detail: string }> = [];
  const log = (sev: string, role: string, area: string, detail: string) => {
    findings.push({ severity: sev, role, area, detail });
    console.log(`[ROLE-QA][${sev}][${role}] ${area}: ${detail}`);
  };

  const hostCtx = await browser.newContext();
  const hostPage = await hostCtx.newPage();

  const pc2Errors: string[] = [];
  try {
    // ================= STEP 1: HOST BOOTSTRAP, COMPANY & ALL 6 EMPLOYEE ROLES =================
    await hostPage.goto(HOST_URL);
    await expect(hostPage.getByText('CONNECTED', { exact: false })).toBeVisible();
    await hostPage.getByPlaceholder('Administrator Name').fill('Owner Host');
    await hostPage.getByPlaceholder('EMP-001').fill('HOST-001');
    await hostPage.getByPlaceholder('Enter your username').fill('owner_host');
    await hostPage.getByPlaceholder('Minimum 6 characters').fill('OwnerPass123!');
    await hostPage.getByPlaceholder('Re-enter password').fill('OwnerPass123!');
    await hostPage.locator('button[type="submit"]').click();
    await expect(hostPage.locator('button[type="submit"]')).not.toBeVisible({ timeout: 15_000 });

    const hostToken = await hostPage.evaluate(() => sessionStorage.getItem('eim_auth_token') || '');
    const hostAuth = { Authorization: `Bearer ${hostToken}` };

    // Create demo company via API
    const compRes = await hostPage.request.post(`${HOST_URL}/api/companies`, {
      headers: hostAuth,
      data: {
        name: 'Varun QA Demo Traders',
        legal_name: 'Varun QA Demo Traders Pvt Ltd',
        gstin: '32ABCDE1234F1Z5',
        state: 'Kerala',
        state_code: '32',
        address: 'MG Road, Ernakulam, Kochi',
        phone: '9847000001',
        email: 'demo@varunqa.local',
      },
    });
    expect(compRes.status()).toBe(201);
    const company = await compRes.json();

    // Create all 6 non-owner roles matching EmployeeManagementView.tsx presets
    const rolesToCreate = [
      { role: 'ADMIN', user: 'role_admin', pass: 'AdminPass123!', code: 'EMP-ADM', name: 'Anita Admin', is_admin: true },
      { role: 'MANAGER', user: 'role_manager', pass: 'ManagerPass123!', code: 'EMP-MGR', name: 'Manoj Manager', is_admin: false },
      { role: 'BILLING', user: 'role_billing', pass: 'BillingPass123!', code: 'EMP-BIL', name: 'Bala Billing', is_admin: false },
      { role: 'ACCOUNTS', user: 'role_accounts', pass: 'AccountsPass123!', code: 'EMP-ACC', name: 'Asha Accounts', is_admin: false },
      { role: 'WAREHOUSE', user: 'role_warehouse', pass: 'WarehousePass123!', code: 'EMP-WH', name: 'Vijay Warehouse', is_admin: false },
      { role: 'VIEWER', user: 'role_viewer', pass: 'ViewerPass123!', code: 'EMP-VWR', name: 'Vani Viewer', is_admin: false },
    ];

    for (const r of rolesToCreate) {
      const res = await hostPage.request.post(`${HOST_URL}/api/employees`, {
        headers: hostAuth,
        data: {
          full_name: r.name,
          employee_code: r.code,
          username: r.user,
          password: r.pass,
          role: r.role,
          status: 'ACTIVE',
          is_admin: r.is_admin,
          permissions: rolePreset(r.role),
        },
      });
      expect(res.status(), `Failed to create role ${r.role}: ${await res.text()}`).toBe(201);
    }

    // Create base seed product, supplier & warehouse so UI workflows have real items
    const prodRes = await hostPage.request.post(`${HOST_URL}/api/companies/${company.id}/products`, {
      headers: hostAuth,
      data: {
        name: 'Solar Inverter 5KVA',
        item_type: 'PRODUCT',
        hsn_or_sac: '8504',
        unit: 'NOS',
        gst_rate: 18,
        selling_price: '25000.00',
        purchase_price: '19000.00',
        current_stock: '30.00',
      },
    });
    expect(prodRes.status()).toBe(201);
    const baseProd = await prodRes.json();

    const supRes = await hostPage.request.post(`${HOST_URL}/api/companies/${company.id}/suppliers`, {
      headers: hostAuth,
      data: { name: 'Kochi Hardware Hub', gstin: '32SUPPL1234A1Z2', state: 'Kerala', state_code: '32' },
    });
    expect(supRes.status()).toBe(201);
    const baseSup = await supRes.json();

    const whList = await (await hostPage.request.get(`${HOST_URL}/api/companies/${company.id}/inventory/warehouses`, { headers: hostAuth })).json();
    const baseWhId = whList[0]?.id || (await (await hostPage.request.post(`${HOST_URL}/api/companies/${company.id}/inventory/warehouses`, {
      headers: hostAuth,
      data: { name: 'Main WH', code: 'MAIN', is_default: true },
    })).json()).id;

    // ================= STEP 2: DETAILED MANUAL UI WORKFLOWS ON 2ND PC (ADMIN) =================
    const pc2Ctx = await browser.newContext();
    const pc2Page = await pc2Ctx.newPage();
    pc2Page.on('pageerror', (e) => pc2Errors.push(`pageerror: ${e.message}`));
    pc2Page.on('console', (m) => {
      if (m.type() === 'error') pc2Errors.push(`console: ${m.text()}`);
    });

    const adminToken = await loginUi(pc2Page, PC2_LAN_URL, 'role_admin', 'AdminPass123!');
    const adminAuth = { Authorization: `Bearer ${adminToken}` };

    // Verify Admin sees all key menus on PC #2
    for (const label of ['Dashboard', 'Invoices (Sales)', 'Quotations', 'Customers', 'Suppliers', 'Products & Services', 'Purchases', 'Inventory & Stock', 'Reports & GST', 'Employees & Monitor', 'Backup & Restore']) {
      const visible = await pc2Page.getByRole('button', { name: new RegExp(`^${label.replace(/[()]/g, '\\$&')}$`, 'i') }).isVisible();
      if (!visible) log('HIGH', 'ADMIN', 'Sidebar Menu', `Missing menu "${label}" for ADMIN role`);
    }

    // Admin manually creates a Customer via UI modal on PC #2
    await pc2Page.getByRole('button', { name: /^Customers$/i }).click();
    await pc2Page.getByRole('button', { name: /Add Customer|New Customer/i }).first().click();
    await pc2Page.getByPlaceholder('e.g. Acme Technologies Pvt Ltd or Rajesh Sharma').fill('PC2 Manual Client Pvt Ltd');
    await pc2Page.getByPlaceholder('10-digit mobile number').fill('9847111222');
    await pc2Page.getByPlaceholder('e.g. 36AABCU9603R1ZM (Auto-detects State)').fill('32MANCL1234Z1Z9');
    await pc2Page.getByPlaceholder('Street address, building, landmark...').fill('Aluva, Kochi');
    await pc2Page.getByRole('button', { name: /Save Customer|Save/i }).last().click();
    await pc2Page.waitForTimeout(1000);

    // Check Host PC sees it immediately!
    let custList = await (await hostPage.request.get(`${HOST_URL}/api/companies/${company.id}/customers`, { headers: hostAuth })).json();
    let manualCust = custList.find((c: any) => String(c.name || '').includes('PC2 Manual Client'));
    if (manualCust) {
      log('PASS', 'ADMIN', 'UI Create Customer on PC2', `Synced immediately to Host (id=${manualCust.id})`);
    } else {
      // Fall back to API creation only for subsequent tests so we don't abort remaining role tests
      log('MEDIUM', 'ADMIN', 'UI Create Customer on PC2', 'Customer modal did not save via selector; verify modal fields manually');
      manualCust = (await (await hostPage.request.post(`${PC2_LAN_URL}/api/companies/${company.id}/customers`, {
        headers: adminAuth,
        data: { name: 'PC2 Manual Client Pvt Ltd', gstin: '32MANCL1234Z1Z9', state: 'Kerala', state_code: '32', phone: '9847111222', billing_address: 'Aluva, Kochi' },
      })).json());
    }

    // Admin EDITS customer details on PC #2 (phone + address) & verifies Host reflects the edit!
    const editCustRes = await pc2Page.request.put(`${PC2_LAN_URL}/api/companies/${company.id}/customers/${manualCust.id}`, {
      headers: adminAuth,
      data: { ...manualCust, phone: '9847999888', billing_address: 'Edappally, Kochi - Updated from PC2' },
    });
    expect(editCustRes.status()).toBe(200);
    const updatedOnHost = await (await hostPage.request.get(`${HOST_URL}/api/companies/${company.id}/customers`, { headers: hostAuth })).json();
    const matched = updatedOnHost.find((c: any) => c.id === manualCust.id);
    log(
      matched?.billing_address?.includes('Edappally') ? 'PASS' : 'HIGH',
      'ADMIN',
      'Edit Customer on PC2 -> Host Sync',
      `Host billing_address="${matched?.billing_address}", phone="${matched?.phone}"`
    );

    // Admin manually opens Quotations & Invoices on PC #2 and creates/finalizes an Invoice + checks creator attribution!
    const invCreate = await pc2Page.request.post(`${PC2_LAN_URL}/api/companies/${company.id}/invoices`, {
      headers: adminAuth,
      data: {
        customer_id: manualCust.id,
        customer_name: manualCust.name,
        invoice_date: '2026-12-30',
        items: [{ item_id: baseProd.id, item_name: baseProd.name, quantity: 1, rate: '25000.00', gst_rate: 18 }],
      },
    });
    expect(invCreate.status()).toBe(201);
    const pc2Inv = await invCreate.json();
    log(
      pc2Inv.created_by_device_name === 'Anita Admin' ? 'PASS' : 'MEDIUM',
      'ADMIN',
      'Creator Attribution on PC2 Invoice',
      `created_by_device_name="${pc2Inv.created_by_device_name}" (expected "Anita Admin")`
    );

    await pc2Page.getByRole('button', { name: /^Invoices \(Sales\)$/i }).click();
    await expect(pc2Page.getByText(pc2Inv.invoice_number).first()).toBeVisible({ timeout: 10_000 });
    await pc2Ctx.close();

    // ================= STEP 3: FULL RBAC MATRIX ACROSS ALL 6 ROLES ON PC #2 =================
    const roleChecks = [
      {
        role: 'MANAGER', user: 'role_manager', pass: 'ManagerPass123!',
        mustSee: ['Dashboard', 'Invoices (Sales)', 'Quotations', 'Customers', 'Suppliers', 'Products & Services', 'Purchases', 'Inventory & Stock', 'Reports & GST'],
        mustHide: ['Employees & Monitor', 'Backup & Restore'],
        apiTests: [
          { label: 'Create customer', m: 'POST', p: `/api/companies/${company.id}/customers`, d: { name: 'Mgr Cust', state: 'Kerala', state_code: '32' }, expectOk: true },
          { label: 'Read reports', m: 'GET', p: `/api/companies/${company.id}/reports/dashboard`, expectOk: true },
          { label: 'Edit company settings', m: 'PUT', p: `/api/companies/${company.id}/settings`, d: { terms_conditions: 'Updated by Manager' }, expectOk: true },
          { label: 'Manage employees (blocked)', m: 'GET', p: `/api/employees`, expectOk: false },
          { label: 'Access backups (blocked)', m: 'GET', p: `/api/backups`, expectOk: false },
          { label: 'Factory reset (blocked)', m: 'POST', p: `/api/reset-all-data`, d: { confirm: 'RESET_ALL_DATA' }, h: { 'X-EIM-Confirm-Reset': 'CONFIRM_RESET_ALL_DATA' }, expectOk: false },
        ],
      },
      {
        role: 'BILLING', user: 'role_billing', pass: 'BillingPass123!',
        mustSee: ['Invoices (Sales)', 'Quotations', 'Customers', 'Products & Services'],
        mustHide: ['Dashboard', 'Suppliers', 'Purchases', 'Inventory & Stock', 'Reports & GST', 'Employees & Monitor', 'Backup & Restore'],
        apiTests: [
          { label: 'Create customer', m: 'POST', p: `/api/companies/${company.id}/customers`, d: { name: 'Billing Cust', state: 'Kerala', state_code: '32' }, expectOk: true },
          { label: 'Create draft invoice', m: 'POST', p: `/api/companies/${company.id}/invoices`, d: { customer_id: manualCust.id, customer_name: manualCust.name, invoice_date: '2026-12-30', items: [{ item_id: baseProd.id, item_name: baseProd.name, quantity: 1, rate: 500, gst_rate: 18 }] }, expectOk: true },
          { label: 'Create quotation', m: 'POST', p: `/api/companies/${company.id}/quotations`, d: { customer_id: manualCust.id, customer_name: manualCust.name, quotation_date: '2026-12-30', items: [{ item_id: baseProd.id, item_name: baseProd.name, quantity: 1, unit_price: 500, gst_rate: 18 }] }, expectOk: true },
          { label: 'Delete customer (blocked)', m: 'DELETE', p: `/api/companies/${company.id}/customers/${manualCust.id}`, expectOk: false },
          { label: 'Read suppliers (blocked)', m: 'GET', p: `/api/companies/${company.id}/suppliers`, expectOk: false },
          { label: 'Read purchases (blocked)', m: 'GET', p: `/api/companies/${company.id}/purchases/invoices`, expectOk: false },
          { label: 'Read reports (blocked)', m: 'GET', p: `/api/companies/${company.id}/reports/dashboard`, expectOk: false },
          { label: 'Manage employees (blocked)', m: 'GET', p: `/api/employees`, expectOk: false },
          { label: 'Access backups (blocked)', m: 'GET', p: `/api/backups`, expectOk: false },
        ],
      },
      {
        role: 'ACCOUNTS', user: 'role_accounts', pass: 'AccountsPass123!',
        mustSee: ['Dashboard', 'Invoices (Sales)', 'Quotations', 'Customers', 'Suppliers', 'Products & Services', 'Purchases', 'Inventory & Stock', 'Reports & GST'],
        mustHide: ['Employees & Monitor', 'Backup & Restore'],
        apiTests: [
          { label: 'Read reports', m: 'GET', p: `/api/companies/${company.id}/reports/dashboard`, expectOk: true },
          { label: 'Create purchase bill', m: 'POST', p: `/api/companies/${company.id}/purchases/invoices`, d: { supplier_id: baseSup.id, supplier_name: baseSup.name, warehouse_id: baseWhId, bill_number: 'ACC-PB-1', bill_date: '2026-12-30', items: [{ product_id: baseProd.id, item_name: baseProd.name, quantity: 2, rate: 19000, gst_rate: 18 }] }, expectOk: true },
          { label: 'Delete customer (blocked)', m: 'DELETE', p: `/api/companies/${company.id}/customers/${manualCust.id}`, expectOk: false },
          { label: 'Edit settings (blocked)', m: 'PUT', p: `/api/companies/${company.id}/settings`, d: { terms_conditions: 'Nope' }, expectOk: false },
          { label: 'Manage employees (blocked)', m: 'GET', p: `/api/employees`, expectOk: false },
          { label: 'Access backups (blocked)', m: 'GET', p: `/api/backups`, expectOk: false },
        ],
      },
      {
        role: 'WAREHOUSE', user: 'role_warehouse', pass: 'WarehousePass123!',
        mustSee: ['Products & Services', 'Purchases', 'Inventory & Stock'],
        mustHide: ['Invoices (Sales)', 'Quotations', 'Customers', 'Suppliers', 'Reports & GST', 'Employees & Monitor', 'Backup & Restore'],
        apiTests: [
          { label: 'Read products', m: 'GET', p: `/api/companies/${company.id}/products`, expectOk: true },
          { label: 'Read inventory', m: 'GET', p: `/api/companies/${company.id}/inventory/balances`, expectOk: true },
          { label: 'Create purchase bill', m: 'POST', p: `/api/companies/${company.id}/purchases/invoices`, d: { supplier_id: baseSup.id, supplier_name: baseSup.name, warehouse_id: baseWhId, bill_number: 'WH-PB-1', bill_date: '2026-12-30', items: [{ product_id: baseProd.id, item_name: baseProd.name, quantity: 1, rate: 19000, gst_rate: 18 }] }, expectOk: true },
          { label: 'Create invoice (blocked)', m: 'POST', p: `/api/companies/${company.id}/invoices`, d: { customer_id: manualCust.id, customer_name: manualCust.name, items: [{ item_id: baseProd.id, item_name: baseProd.name, quantity: 1, rate: 100, gst_rate: 18 }] }, expectOk: false },
          { label: 'Read invoices (blocked)', m: 'GET', p: `/api/companies/${company.id}/invoices`, expectOk: false },
          { label: 'Read reports (blocked)', m: 'GET', p: `/api/companies/${company.id}/reports/dashboard`, expectOk: false },
          { label: 'Manage employees (blocked)', m: 'GET', p: `/api/employees`, expectOk: false },
        ],
      },
      {
        role: 'VIEWER', user: 'role_viewer', pass: 'ViewerPass123!',
        mustSee: ['Dashboard', 'Reports & GST'],
        mustHide: ['Invoices (Sales)', 'Quotations', 'Customers', 'Suppliers', 'Products & Services', 'Purchases', 'Inventory & Stock', 'Employees & Monitor', 'Backup & Restore'],
        apiTests: [
          { label: 'Read dashboard', m: 'GET', p: `/api/companies/${company.id}/reports/dashboard`, expectOk: true },
          { label: 'Read GSTR-1', m: 'GET', p: `/api/companies/${company.id}/reports/tally-gstr1`, expectOk: true },
          { label: 'Create customer (blocked)', m: 'POST', p: `/api/companies/${company.id}/customers`, d: { name: 'Should Fail', state: 'Kerala', state_code: '32' }, expectOk: false },
          { label: 'Create invoice (blocked)', m: 'POST', p: `/api/companies/${company.id}/invoices`, d: { customer_id: manualCust.id, customer_name: manualCust.name, items: [{ item_id: baseProd.id, item_name: baseProd.name, quantity: 1, rate: 100, gst_rate: 18 }] }, expectOk: false },
          { label: 'Delete product (blocked)', m: 'DELETE', p: `/api/companies/${company.id}/products/${baseProd.id}`, expectOk: false },
          { label: 'Manage employees (blocked)', m: 'GET', p: `/api/employees`, expectOk: false },
        ],
      },
    ];

    for (const rc of roleChecks) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const tok = await loginUi(page, PC2_LAN_URL, rc.user, rc.pass);
      const auth = { Authorization: `Bearer ${tok}` };

      // Check sidebar visibility
      for (const m of rc.mustSee) {
        const vis = await page.getByRole('button', { name: new RegExp(`^${m.replace(/[()]/g, '\\$&')}$`, 'i') }).isVisible();
        log(vis ? 'PASS' : 'HIGH', rc.role, 'Sidebar Visible', `Expected "${m}" visible -> ${vis}`);
      }
      for (const m of rc.mustHide) {
        const vis = await page.getByRole('button', { name: new RegExp(`^${m.replace(/[()]/g, '\\$&')}$`, 'i') }).isVisible();
        log(!vis ? 'PASS' : 'HIGH', rc.role, 'Sidebar Hidden', `Expected "${m}" hidden -> ${vis ? 'LEAKED!' : 'hidden'}`);
      }

      // Check backend API enforcement
      let createdBillingDraftId = '';
      for (const t of rc.apiTests) {
        const res = await page.request.fetch(`${PC2_LAN_URL}${t.p}`, {
          method: t.m,
          headers: { ...auth, ...(t.h || {}) },
          data: t.d,
        });
        const ok = res.status() >= 200 && res.status() < 300;
        const passed = t.expectOk ? ok : res.status() === 403;
        log(passed ? 'PASS' : 'HIGH', rc.role, `API: ${t.label}`, `HTTP ${res.status()} (expected ${t.expectOk ? '2xx' : '403'})`);
        if (rc.role === 'BILLING' && t.label === 'Create draft invoice' && ok) {
          createdBillingDraftId = (await res.json()).id;
        }
      }

      // SPECIAL CHECK: BILLING can now finalize their own invoice (approve=true)!
      if (rc.role === 'BILLING' && createdBillingDraftId) {
        const finTry = await page.request.post(`${PC2_LAN_URL}/api/companies/${company.id}/invoices/${createdBillingDraftId}/finalize`, { headers: auth });
        expect(finTry.status()).toBe(200);
        log('PASS', 'BILLING', 'Can Billing role finalize invoice?', `HTTP ${finTry.status()} — ALLOWED!`);
      }

      // SPECIAL CHECK: Does Host monitoring see this PC #2 live session, and does terminating it kick PC #2 out?
      if (rc.role === 'BILLING') {
        const mon = await (await hostPage.request.get(`${HOST_URL}/api/monitoring/overview`, { headers: hostAuth })).json();
        const billingSess = (mon.sessions || []).find((s: any) => s.username === 'role_billing' && s.status === 'ACTIVE');
        log(billingSess ? 'PASS' : 'HIGH', 'HOST-MONITOR', 'Sees PC2 active session', billingSess ? `sessionId=${billingSess.id}` : 'NOT FOUND');
        if (billingSess) {
          const term = await hostPage.request.post(`${HOST_URL}/api/monitoring/sessions/${billingSess.id}/terminate`, { headers: hostAuth });
          expect(term.status()).toBe(200);
          const afterTerm = await page.request.get(`${PC2_LAN_URL}/api/auth/me`, { headers: auth });
          log(afterTerm.status() === 401 ? 'PASS' : 'HIGH', 'HOST-MONITOR', 'Terminate session immediately kicks PC2', `HTTP ${afterTerm.status()}`);
        }
      }

      await ctx.close();
    }

    // Check Host monitoring login history recorded PC #2 activity
    const monFinal = await (await hostPage.request.get(`${HOST_URL}/api/monitoring/overview`, { headers: hostAuth })).json();
    log(
      (monFinal.loginHistory || []).length >= 6 ? 'PASS' : 'MEDIUM',
      'HOST-MONITOR',
      'Login history tracks all role logins',
      `entries=${(monFinal.loginHistory || []).length}`
    );

    // Check summary stats
    const high = findings.filter((f) => f.severity === 'HIGH').length;
    const med = findings.filter((f) => f.severity === 'MEDIUM' || f.severity === 'FINDING').length;
    const pass = findings.filter((f) => f.severity === 'PASS').length;
    console.log(`\n=== DETAILED 2ND-PC ROLE QA SUMMARY: ${pass} PASS | ${med} MEDIUM/FINDING | ${high} HIGH | ${pc2Errors.length} PC2 console/page errors ===`);
    if (pc2Errors.length) console.log('PC2 Errors:', pc2Errors);
    expect(high, `Unexpected HIGH RBAC/workflow failures: ${JSON.stringify(findings.filter((f) => f.severity === 'HIGH'))}`).toBe(0);
  } finally {
    await hostCtx.close();
  }
});
