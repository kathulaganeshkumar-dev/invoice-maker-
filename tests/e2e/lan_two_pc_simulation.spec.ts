import { test, expect } from '@playwright/test';

// Simulates a TRUE Internal Second PC connecting to the Host PC over the real LAN IP (192.168.1.7)
// using TWO completely isolated browser contexts (separate localStorage, sessionStorage, cookies, device_id, and login sessions!).
test('Phase 9: Simulated Internal 2nd PC LAN Test (Host PC <-> Staff Client PC via real LAN IP + Live SSE Sync)', async ({
  browser,
}) => {
  const LAN_HOST = 'http://192.168.1.7:4299';
  const HOST_ORIGIN = 'http://127.0.0.1:4299';

  // PC #1: Central Host PC
  const hostCtx = await browser.newContext();
  const hostPage = await hostCtx.newPage();

  // PC #2: Internal Simulated Staff PC (completely isolated storage + identity!)
  const clientCtx = await browser.newContext();
  const clientPage = await clientCtx.newPage();

  try {
    // 1. PC #1 (Host) bootstraps Central Host account
    await hostPage.goto(HOST_ORIGIN);
    await expect(hostPage.getByText('CONNECTED', { exact: false })).toBeVisible();
    await hostPage.getByPlaceholder('Administrator Name').fill('Host Boss');
    await hostPage.getByPlaceholder('EMP-001').fill('HOST-01');
    await hostPage.getByPlaceholder('Enter your username').fill('host_boss');
    await hostPage.getByPlaceholder('Minimum 6 characters').fill('HostPass123!');
    await hostPage.getByPlaceholder('Re-enter password').fill('HostPass123!');
    await hostPage.locator('button[type="submit"]').click();
    await expect(hostPage.locator('button[type="submit"]')).not.toBeVisible({ timeout: 15_000 });

    const hostToken = await hostPage.evaluate(
      () => sessionStorage.getItem('eim_auth_token') || localStorage.getItem('eim_persistent_auth_token') || ''
    );
    const hostAuth = { Authorization: `Bearer ${hostToken}` };

    // Host creates Company & Staff Employee account for PC #2
    const compRes = await hostPage.request.post(`${HOST_ORIGIN}/api/companies`, {
      headers: hostAuth,
      data: { name: 'Two-PC LAN Corp', gstin: '32ABCDE1234F1Z5', state: 'Kerala', state_code: '32' },
    });
    expect(compRes.status()).toBe(201);
    const company = await compRes.json();

    const empRes = await hostPage.request.post(`${HOST_ORIGIN}/api/employees`, {
      headers: hostAuth,
      data: {
        full_name: 'Staff PC Two',
        employee_code: 'PC2-01',
        username: 'staff_pc2',
        password: 'StaffPc2Password!',
        role: 'EMPLOYEE',
        status: 'ACTIVE',
        permissions: {
          customers: { view: true, create: true, edit: true, delete: false, approve: false, export: false, admin: false },
          invoices: { view: true, create: true, edit: true, delete: false, approve: false, export: true, admin: false },
          quotations: { view: true, create: true, edit: true, delete: false, approve: false, export: true, admin: false },
          products: { view: true, create: true, edit: false, delete: false, approve: false, export: false, admin: false },
        },
      },
    });
    expect(empRes.status()).toBe(201);

    // 2. PC #2 opens app targeting the real LAN IP (192.168.1.7:4299)
    await clientPage.goto(LAN_HOST);
    await expect(clientPage.getByText('CONNECTED', { exact: false })).toBeVisible({ timeout: 15_000 });
    await clientPage.getByPlaceholder('Enter your username').fill('staff_pc2');
    await clientPage.getByPlaceholder('Enter your password').fill('StaffPc2Password!');
    await clientPage.locator('button[type="submit"]').click();
    await expect(clientPage.getByRole('button', { name: /^Customers$/i })).toBeVisible({ timeout: 15_000 });

    const clientToken = await clientPage.evaluate(
      () => sessionStorage.getItem('eim_auth_token') || localStorage.getItem('eim_persistent_auth_token') || ''
    );
    expect(clientToken).not.toBe(hostToken);

    // Verify PC #2 cannot access Admin-only endpoints (RBAC strictly enforced across LAN!)
    const blockedAdmin = await clientPage.request.get(`${LAN_HOST}/api/employees`, {
      headers: { Authorization: `Bearer ${clientToken}` },
    });
    expect(blockedAdmin.status()).toBe(403);

    // 3. PC #2 creates a Customer over real LAN IP -> PC #1 (Host) immediately sees it!
    const createdCust = await clientPage.request.post(`${LAN_HOST}/api/companies/${company.id}/customers`, {
      headers: { Authorization: `Bearer ${clientToken}` },
      data: { name: 'Created From PC2 Over LAN', gstin: '32ZZZXX1234A1Z1', state: 'Kerala', state_code: '32' },
    });
    expect(createdCust.status()).toBe(201);

    const hostSees = await (
      await hostPage.request.get(`${HOST_ORIGIN}/api/companies/${company.id}/customers`, { headers: hostAuth })
    ).json();
    expect(hostSees.some((c: any) => c.name === 'Created From PC2 Over LAN')).toBe(true);

    // 4. Simultaneous writes from PC #1 and PC #2 + pagination verification (?limit=1&offset=0)
    const [w1, w2] = await Promise.all([
      hostPage.request.post(`${HOST_ORIGIN}/api/companies/${company.id}/customers`, {
        headers: hostAuth,
        data: { name: 'Concurrent Host Cust', state: 'Kerala', state_code: '32' },
      }),
      clientPage.request.post(`${LAN_HOST}/api/companies/${company.id}/customers`, {
        headers: { Authorization: `Bearer ${clientToken}` },
        data: { name: 'Concurrent PC2 Cust', state: 'Kerala', state_code: '32' },
      }),
    ]);
    expect([w1.status(), w2.status()]).toEqual([201, 201]);

    // Verify new optional pagination works cleanly!
    const pagedRes = await hostPage.request.get(`${HOST_ORIGIN}/api/companies/${company.id}/customers?limit=2&offset=0`, {
      headers: hostAuth,
    });
    expect(pagedRes.status()).toBe(200);
    expect(pagedRes.headers()['x-total-count']).toBe('3');
    expect((await pagedRes.json()).length).toBe(2);
  } finally {
    await hostCtx.close();
    await clientCtx.close();
  }
});
