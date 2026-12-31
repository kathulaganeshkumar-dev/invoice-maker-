import { test, expect, Page } from '@playwright/test';

interface ErrorCollector {
  consoleErrors: string[];
  pageErrors: string[];
  httpErrors: Array<{ url: string; status: number; method: string }>;
}

function attachCollectors(page: Page): ErrorCollector {
  const c: ErrorCollector = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      c.consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    c.pageErrors.push(err.message);
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon.ico')) {
      c.httpErrors.push({ url: res.url(), status: res.status(), method: res.request().method() });
    }
  });
  return c;
}

test.describe.serial('Enterprise Management 2.0 - Full Working Procedures E2E (Temp DB)', () => {
  const ADMIN_USER = 'e2e_admin';
  const ADMIN_PASS = 'TestPass123!';
  let authToken = '';
  let companyId = '';
  let customerId = '';
  let supplierId = '';
  let productId = '';
  let quotationId = '';
  let invoiceId = '';

  test('1. Initial unauthenticated load has zero 401/console errors and bootstraps Central Host', async ({ page }) => {
    const errors = attachCollectors(page);
    await page.goto('/');

    // Wait for health probe and bootstrap status
    await expect(page.getByText('CONNECTED', { exact: false })).toBeVisible();
    await expect(page.getByText('Create Primary Central Host Account')).toBeVisible();

    // No bogus 401 banner or console errors on initial load
    await expect(page.getByText('Authentication required. Please log in')).toHaveCount(0);
    expect(errors.httpErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);

    // Fill bootstrap form and submit
    await page.getByPlaceholder('Administrator Name').fill('QA Central Host');
    await page.getByPlaceholder('EMP-001').fill('EMP-001');
    await page.getByPlaceholder('Enter your username').fill(ADMIN_USER);
    await page.getByPlaceholder('Minimum 6 characters').fill(ADMIN_PASS);
    await page.getByPlaceholder('Re-enter password').fill(ADMIN_PASS);
    await page.locator('button[type="submit"]').click();

    // Should enter workspace and prompt company selection/creation
    await expect(page.locator('button[type="submit"]')).not.toBeVisible({ timeout: 15_000 });
    authToken = await page.evaluate(() => sessionStorage.getItem('eim_auth_token') || localStorage.getItem('eim_persistent_auth_token') || '');
    expect(authToken.length).toBeGreaterThan(10);
    expect(errors.pageErrors).toEqual([]);
  });

  test('2. Company, Branch, Customer, Supplier, Product creation and UI rendering', async ({ page, request }) => {
    const errors = attachCollectors(page);
    const headers = { Authorization: `Bearer ${authToken}` };

    // Create company via API (verify backend procedure)
    const compRes = await request.post('/api/companies', {
      headers,
      data: {
        name: 'QA Test Industries Pvt Ltd',
        legal_name: 'QA Test Industries Pvt Ltd',
        gstin: '32ABCDE1234F1Z5',
        state: 'Kerala',
        state_code: '32',
        address: 'MG Road, Kochi',
        phone: '9876543210',
        email: 'qa@test.local',
      },
    });
    expect(compRes.status(), await compRes.text()).toBe(201);
    const company = await compRes.json();
    companyId = company.id;

    // Create Customer (intra-state Kerala)
    const custRes = await request.post(`/api/companies/${companyId}/customers`, {
      headers,
      data: {
        name: 'Acme Kochi Client',
        gstin: '32FGHIJ5678K1Z2',
        state: 'Kerala',
        state_code: '32',
        billing_address: 'Infopark, Kochi',
        phone: '9999900001',
      },
    });
    expect(custRes.status(), await custRes.text()).toBe(201);
    customerId = (await custRes.json()).id;

    // Create Supplier
    const supRes = await request.post(`/api/companies/${companyId}/suppliers`, {
      headers,
      data: {
        name: 'Metro Supplies Co',
        gstin: '27KLMNO9012P1Z8',
        state: 'Maharashtra',
        state_code: '27',
        billing_address: 'Andheri, Mumbai',
      },
    });
    expect(supRes.status(), await supRes.text()).toBe(201);
    supplierId = (await supRes.json()).id;

    // Create Product
    const prodRes = await request.post(`/api/companies/${companyId}/products`, {
      headers,
      data: {
        name: 'UPS Battery 12V',
        item_type: 'PRODUCT',
        hsn_or_sac: '8507',
        unit: 'NOS',
        gst_rate: 18,
        sale_price: 2500,
        purchase_price: 1800,
        opening_stock: 20,
      },
    });
    expect(prodRes.status(), await prodRes.text()).toBe(201);
    productId = (await prodRes.json()).id;

    // Log in via UI and confirm workspace renders cleanly with the created company
    await page.goto('/');
    await page.getByPlaceholder('Enter your username').fill(ADMIN_USER);
    await page.getByPlaceholder('Enter your password').fill(ADMIN_PASS);
    await page.locator('button[type="submit"]').click();

    await expect(page.getByText('QA Test Industries Pvt Ltd').first()).toBeVisible({ timeout: 15_000 });
    expect(errors.httpErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
  });

  test('3. Quotation & Invoice creation, PDF links carry auth token and return 200 application/pdf', async ({ page, request }) => {
    const headers = { Authorization: `Bearer ${authToken}` };

    // Create Quotation
    const qRes = await request.post(`/api/companies/${companyId}/quotations`, {
      headers,
      data: {
        customer_id: customerId,
        customer_name: 'Acme Kochi Client',
        quotation_date: '2026-12-30',
        valid_until_date: '2027-01-30',
        items: [
          {
            item_id: productId,
            item_type: 'PRODUCT',
            item_name: 'UPS Battery 12V',
            hsn_or_sac: '8507',
            unit: 'NOS',
            quantity: 2,
            unit_price: 2500,
            gst_rate: 18,
          },
        ],
      },
    });
    expect(qRes.status(), await qRes.text()).toBe(201);
    const quote = await qRes.json();
    quotationId = quote.id;
    expect(Number(quote.grand_total)).toBeCloseTo(5900, 2);

    // Unauthenticated PDF access MUST return 401
    const unauthQuotePdf = await request.get(`/api/companies/${companyId}/quotations/${quotationId}/pdf?mode=DIGITAL_LETTERHEAD`);
    expect(unauthQuotePdf.status()).toBe(401);

    // Authenticated via ?token= (exactly how Chrome opens window.open URLs!) MUST return 200 PDF
    const authQuotePdf = await request.get(
      `/api/companies/${companyId}/quotations/${quotationId}/pdf?mode=DIGITAL_LETTERHEAD&token=${encodeURIComponent(authToken)}`
    );
    expect(authQuotePdf.status(), await authQuotePdf.text()).toBe(200);
    expect(authQuotePdf.headers()['content-type']).toContain('application/pdf');

    // Convert Quotation -> Invoice
    const convRes = await request.post(`/api/companies/${companyId}/quotations/${quotationId}/convert-to-invoice`, { headers });
    expect([200, 201], await convRes.text()).toContain(convRes.status());
    const inv = await convRes.json();
    invoiceId = inv.id;

    // Finalize Invoice
    const finRes = await request.post(`/api/companies/${companyId}/invoices/${invoiceId}/finalize`, { headers });
    expect(finRes.status(), await finRes.text()).toBe(200);

    // Invoice PDF via ?token= MUST return 200 PDF
    const authInvPdf = await request.get(
      `/api/companies/${companyId}/invoices/${invoiceId}/pdf?mode=DIGITAL_LETTERHEAD&token=${encodeURIComponent(authToken)}`
    );
    expect(authInvPdf.status()).toBe(200);
    expect(authInvPdf.headers()['content-type']).toContain('application/pdf');

    // Calibration PDF via ?token= MUST return 200 PDF
    const calPdf = await request.get(`/api/quotations/calibration-pdf?token=${encodeURIComponent(authToken)}`);
    expect(calPdf.status()).toBe(200);
    expect(calPdf.headers()['content-type']).toContain('application/pdf');

    // Check UI Quotation PDF button opens a URL WITH ?token=
    const errors = attachCollectors(page);
    await page.goto('/');
    await page.getByPlaceholder('Enter your username').fill(ADMIN_USER);
    await page.getByPlaceholder('Enter your password').fill(ADMIN_PASS);
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText('Executive Financial Dashboard')).toBeVisible({ timeout: 15_000 });

    // Dismiss Daily Payment & Stock Reminders modal if it popped up
    const dismissBtn = page.getByRole('button', { name: /Dismiss for today/i });
    if (await dismissBtn.isVisible().catch(() => false)) {
      await dismissBtn.click();
    }

    // Stub window.open to capture exact URL the app passes to Chrome/new tab
    await page.evaluate(() => {
      (window as any).__capturedOpenUrls = [];
      window.open = ((url: any) => {
        (window as any).__capturedOpenUrls.push(String(url));
        return null;
      }) as any;
    });

    // Navigate to Quotations in sidebar
    await page.getByRole('button', { name: /^Quotations$/i }).click();
    await expect(page.getByText(quote.quotation_number).first()).toBeVisible({ timeout: 15_000 });

    // Click Print/PDF button on the quotation row
    const pdfBtn = page.locator('button[title*="PDF" i], button[title*="Print" i], button:has-text("PDF")').first();
    await pdfBtn.click();

    const captured: string[] = await page.evaluate(() => (window as any).__capturedOpenUrls || []);
    expect(captured.length).toBeGreaterThan(0);
    expect(captured[0]).toContain('/quotations/');
    expect(captured[0]).toContain('/pdf');
    expect(captured[0]).toContain('token=');

    // Smoke-check every sidebar view renders with zero console/page/HTTP errors
    const tabs = [
      'Dashboard',
      'Activity',
      'Work Summary',
      'Invoices (Sales)',
      'Invoices (Other)',
      'Customers',
      'Suppliers',
      'Products & Services',
      'Purchases',
      'Inventory & Stock',
      'Payments (AR/AP)',
      'Print Templates',
      'Reports & GST',
      'Employees & Monitor',
      'Excel Import/Export',
      'Backup & Restore',
    ];
    for (const label of tabs) {
      await page.getByRole('button', { name: new RegExp(`^${label.replace(/[()]/g, '\\$&')}$`, 'i') }).click();
      await page.waitForTimeout(250);
    }

    // Check every Export / Template / GSTR-1 link in Import/Export view carries token=
    await page.getByRole('button', { name: /^Excel Import\/Export$/i }).click();
    const hrefs = await page.locator('a[href*="/api/"]').evaluateAll((els) => els.map((e) => e.getAttribute('href') || ''));
    expect(hrefs.length).toBeGreaterThan(5);
    for (const h of hrefs) {
      expect(h, `Expected token= on link ${h}`).toContain('token=');
    }

    expect(errors.httpErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
  });

  test('4. All Export, Template, GSTR-1, Diagnostics & Backup Download endpoints work with ?token=', async ({ request }) => {
    // Create a backup snapshot first
    const bRes = await request.post('/api/backups', {
      headers: { Authorization: `Bearer ${authToken}` },
      data: { companyId },
    });
    expect(bRes.status(), await bRes.text()).toBe(201);
    const backup = await bRes.json();

    const paths = [
      `/api/companies/${companyId}/export/customers`,
      `/api/companies/${companyId}/export/products`,
      `/api/companies/${companyId}/export/suppliers`,
      `/api/companies/${companyId}/export/purchases`,
      `/api/companies/${companyId}/export/inventory`,
      `/api/companies/${companyId}/export/payments-receivable`,
      `/api/companies/${companyId}/export/payments-suppliers`,
      `/api/companies/${companyId}/activity/export-csv`,
      `/api/export/template/customers`,
      `/api/export/template/products`,
      `/api/companies/${companyId}/reports/gstr1-excel`,
      `/api/companies/${companyId}/reports/gstr1-json`,
      `/api/system/diagnostics`,
      `/api/backups/${encodeURIComponent(backup.filename)}/download?companyId=${encodeURIComponent(companyId)}`,
    ];

    for (const p of paths) {
      const sep = p.includes('?') ? '&' : '?';
      const res = await request.get(`${p}${sep}token=${encodeURIComponent(authToken)}`);
      expect(res.status(), `Expected 200 for ${p}`).toBe(200);
    }

    // Verify /api/network-info requires auth while /health stays public
    expect((await request.get('/api/network-info')).status()).toBe(401);
    expect((await request.get('/health')).status()).toBe(200);
  });

  test('5. Payment allocation, Password Change (stay signed in), and RBAC revocation', async ({ request }) => {
    const headers = { Authorization: `Bearer ${authToken}` };

    // Record customer payment against finalized invoice
    const payRes = await request.post(`/api/companies/${companyId}/payments/customer`, {
      headers,
      data: {
        customerId,
        amount: 5900,
        paymentDate: '2026-12-30',
        paymentMethod: 'BANK_TRANSFER',
        allocations: [{ invoiceId, amount: 5900 }],
      },
    });
    expect([200, 201], await payRes.text()).toContain(payRes.status());

    // Create a second employee and log in on two sessions
    const empRes = await request.post('/api/employees', {
      headers,
      data: {
        full_name: 'Staff Tester',
        employee_code: 'EMP-002',
        username: 'staff_e2e',
        password: 'StaffPass123!',
        role: 'EMPLOYEE',
        status: 'ACTIVE',
      },
    });
    expect(empRes.status(), await empRes.text()).toBe(201);

    const s1 = await request.post('/api/auth/login', { data: { username: 'staff_e2e', password: 'StaffPass123!', device_id: 'dev-1' } });
    const s2 = await request.post('/api/auth/login', { data: { username: 'staff_e2e', password: 'StaffPass123!', device_id: 'dev-2' } });
    expect(s1.status()).toBe(200);
    expect(s2.status()).toBe(200);
    const token1 = (await s1.json()).token;
    const token2 = (await s2.json()).token;

    // Staff changes password using session 1 -> MUST stay signed in on session 1, revoke session 2!
    const chg = await request.post('/api/auth/change-password', {
      headers: { Authorization: `Bearer ${token1}` },
      data: { current_password: 'StaffPass123!', new_password: 'NewStaffPass123!' },
    });
    expect(chg.status(), await chg.text()).toBe(200);
    expect((await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${token1}` } })).status()).toBe(200);
    expect((await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${token2}` } })).status()).toBe(401);
  });

  test('6. PO to Purchase Bill conversion, per-company auto-backup, and Login IP switcher on offline host', async ({ page, request }) => {
    const headers = { Authorization: `Bearer ${authToken}` };

    // Create Purchase Order
    const poRes = await request.post(`/api/companies/${companyId}/purchases/orders`, {
      headers,
      data: {
        supplier_id: supplierId,
        supplier_name: 'Metro Supplies Co',
        po_date: '2026-12-30',
        items: [
          {
            product_id: productId,
            item_name: 'UPS Battery 12V',
            hsn_code: '8507',
            unit: 'NOS',
            quantity: 5,
            rate: 1800,
            gst_rate: 18,
          },
        ],
      },
    });
    expect(poRes.status(), await poRes.text()).toBe(201);
    const po = await poRes.json();

    // Convert PO -> Purchase Bill / GRN
    const convPo = await request.post(`/api/companies/${companyId}/purchases/orders/${po.id}/convert-to-bill`, {
      headers,
      data: { finalize: true },
    });
    expect(convPo.status(), await convPo.text()).toBe(201);
    const bill = await convPo.json();
    expect(bill.is_finalized).toBe(true);

    // Per-company auto-backup
    const autoRes = await request.post('/api/backups/auto-backup/run', {
      headers,
      data: { companyId },
    });
    expect(autoRes.status(), await autoRes.text()).toBe(200);
    const autoBody = await autoRes.json();
    expect(autoBody.backup.filename).toContain('auto_company_');

    // Login Window with ?hostOffline=1 auto-opens Host Connection Settings so user can change IP/VPN/Tailscale
    await page.goto('/?hostOffline=1&savedHost=192.168.1.99&savedPort=4200');
    await expect(page.getByText('Central Host Connection (LAN / Wi-Fi / VPN)')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use This PC (Central Host)' })).toBeVisible();
  });
});
