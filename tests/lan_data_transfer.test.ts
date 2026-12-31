// tests/lan_data_transfer.test.ts - Automated Verification of LAN Connection Mode and Multi-PC Data Transfer
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { startServer, stopServer } from '../src/server/index';

const TEST_PORT = 4299;
const privateLanAddress = Object.values(os.networkInterfaces())
  .flatMap((entries) => entries || [])
  .filter((entry) => entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.'))
  .map((entry) => entry.address)
  .find((address) => {
    const [first, second] = address.split('.').map(Number);
    return first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31) ||
      (first === 100 && second >= 64 && second <= 127);
  });
const LAN_HOST_ADDRESS = privateLanAddress || '127.0.0.1';
const HOST_BASE = `http://${LAN_HOST_ADDRESS}:${TEST_PORT}`;

function makeHttpRequest(
  method: string,
  urlPath: string,
  body?: any,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: any; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const reqHeaders: Record<string, string> = {
      Accept: 'application/json',
      Origin: HOST_BASE,
      ...headers,
    };
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload).toString();
    }

    const req = http.request(
      `${HOST_BASE}${urlPath}`,
      {
        method,
        headers: reqHeaders,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk.toString();
        });
        res.on('end', () => {
          let parsed: any = null;
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = raw;
          }
          resolve({ status: res.statusCode || 0, body: parsed, headers: res.headers });
        });
      }
    );

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('LAN Connection Mode & Real-time Data Transfer Verification', () => {
  let tempDir: string;
  let testCompanyId: string;
  let defaultBranchId: string;
  let hostToken: string;
  let priyaToken: string;
  let anikaToken: string;

  beforeAll(async () => {
    // 1. Isolate test database in temporary directory
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-lan-test-'));
    process.env.APP_DATA_DIR = tempDir;
    process.env.SERVER_HOST = '0.0.0.0'; // Bound to all network interfaces like Main Office PC

    // 2. Start embedded server in LAN Host mode on TEST_PORT
    await startServer(TEST_PORT);

    // 3. Bootstrap Central Host account for authenticated LAN tests
    const bootRes = await makeHttpRequest('POST', '/api/auth/bootstrap-admin', {
      full_name: 'Main Office Host Admin',
      employee_code: 'EMP-HOST',
      username: 'lan_host_admin',
      password: 'HostPassword123!',
      device_id: 'pc-host-main',
      device_name: 'Main Office Host PC',
    });
    expect(bootRes.status).toBe(201);
    hostToken = bootRes.body.token;
  });

  afterAll(async () => {
    await stopServer();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  });

  it('1. Verifies LAN Host service is running and health probe succeeds', async () => {
    const res = await makeHttpRequest('GET', '/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.timestamp).toBeDefined();
  });

  it('2. Verifies network-info endpoint requires admin auth and reports serverHost and LAN IP addresses', async () => {
    const unauth = await makeHttpRequest('GET', '/api/network-info');
    expect(unauth.status).toBe(401);
    const res = await makeHttpRequest('GET', '/api/network-info', undefined, {
      Authorization: `Bearer ${hostToken}`,
    });
    expect(res.status).toBe(200);
    expect(res.body.serverHost).toBe('0.0.0.0');
    expect(res.body.serverPort).toBe(TEST_PORT);
    expect(Array.isArray(res.body.localIps)).toBe(true);
  });

  it('2a. LAN CORS accepts a same-host Tailscale origin for browser clients', async () => {
    const tailscaleOrigin = `http://100.100.10.20:${TEST_PORT}`;
    const res = await makeHttpRequest('OPTIONS', '/api/workstations/staff', undefined, {
      Origin: tailscaleOrigin,
      Host: `100.100.10.20:${TEST_PORT}`,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,x-eim-device-id,x-eim-admin-pin',
    });
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(tailscaleOrigin);
  });

  it('3. Host PC (MD Admin) creates a company and configures a Staff Member with permissions', async () => {
    // Create company from Host
    const companyRes = await makeHttpRequest(
      'POST',
      '/api/companies',
      {
        name: 'Apex Global Traders',
        legal_name: 'Apex Global Traders Private Limited',
        registered_address: '101 Cyber City, Gurugram',
        state: 'Haryana',
        state_code: '06',
        pin_code: '122002',
        phone: '+91 98111 22334',
        email: 'accounts@apexglobal.example',
      },
      {
        Authorization: `Bearer ${hostToken}`,
        'x-eim-device-id': 'pc-host-main',
        'x-eim-device-name': 'Main Office Host PC',
        'x-eim-admin-pin': '1234',
      }
    );
    expect(companyRes.status).toBe(201);
    testCompanyId = companyRes.body.id;

    // Retrieve default branch
    const branchRes = await makeHttpRequest(
      'GET',
      `/api/companies/${testCompanyId}/branches`,
      null,
      { Authorization: `Bearer ${hostToken}` }
    );
    expect(branchRes.status).toBe(200);
    expect(branchRes.body.length).toBeGreaterThan(0);
    defaultBranchId = branchRes.body[0].id;

    // Create authenticated staff member accounts matching LAN workstations
    const priyaEmp = await makeHttpRequest(
      'POST',
      '/api/employees',
      {
        full_name: 'Priya Billing',
        employee_code: 'EMP-PRIYA',
        username: 'priya_billing',
        password: 'PriyaPassword123!',
        role: 'EMPLOYEE',
        status: 'ACTIVE',
        permissions: {
          invoices: { view: true, create: true, edit: true, delete: false, approve: false, export: true, admin: false },
          quotations: { view: true, create: true, edit: true, delete: false, approve: false, export: true, admin: false },
          customers: { view: true, create: true, edit: true, delete: false, approve: false, export: false, admin: false },
          products: { view: true, create: true, edit: false, delete: false, approve: false, export: false, admin: false },
        },
      },
      { Authorization: `Bearer ${hostToken}` }
    );
    expect(priyaEmp.status).toBe(201);

    const anikaEmp = await makeHttpRequest(
      'POST',
      '/api/employees',
      {
        full_name: 'Anika Accounts',
        employee_code: 'EMP-ANIKA',
        username: 'anika_accounts',
        password: 'AnikaPassword123!',
        role: 'EMPLOYEE',
        status: 'ACTIVE',
        permissions: {
          invoices: { view: true, create: true, edit: true, delete: false, approve: false, export: true, admin: false },
          customers: { view: true, create: true, edit: true, delete: false, approve: false, export: false, admin: false },
        },
      },
      { Authorization: `Bearer ${hostToken}` }
    );
    expect(anikaEmp.status).toBe(201);

    const priyaLogin = await makeHttpRequest('POST', '/api/auth/login', {
      username: 'priya_billing',
      password: 'PriyaPassword123!',
      device_id: 'pc-staff-laptop-02',
      device_name: 'Billing Desk Laptop',
    });
    expect(priyaLogin.status).toBe(200);
    priyaToken = priyaLogin.body.token;

    const anikaLogin = await makeHttpRequest('POST', '/api/auth/login', {
      username: 'anika_accounts',
      password: 'AnikaPassword123!',
      device_id: 'pc-staff-laptop-03',
      device_name: 'Accounts Desk PC',
    });
    expect(anikaLogin.status).toBe(200);
    anikaToken = anikaLogin.body.token;
  });

  it('4. Client Computer 2 connects as "Priya Billing" and accesses the system', async () => {
    const clientRes = await makeHttpRequest('GET', '/api/auth/me', null, {
      Authorization: `Bearer ${priyaToken}`,
    });
    expect(clientRes.status).toBe(200);
    expect(clientRes.body.session.fullName).toBe('Priya Billing');
    expect(clientRes.body.session.permissions.invoices.create).toBe(true);
    expect(clientRes.body.session.permissions.customers.create).toBe(true);
    expect(clientRes.body.session.permissions.reports.view).toBe(false);
  });

  it('5. Client Computer 2 creates a Customer over the LAN network', async () => {
    const custRes = await makeHttpRequest(
      'POST',
      `/api/companies/${testCompanyId}/customers`,
      {
        name: 'Zenith Logistics Ltd',
        company_name: 'Zenith Logistics Limited',
        contact_person: 'Vikram Mehta',
        mobile: '+91 99887 76655',
        email: 'vikram@zenithlogistics.example',
        billing_address: 'Sector 18, Commercial Belt, Noida',
        city: 'Noida',
        state: 'Uttar Pradesh',
        state_code: '09',
        pin_code: '201301',
        gstin: '09AAACZ1234M1Z2',
      },
      { Authorization: `Bearer ${priyaToken}` }
    );
    expect(custRes.status).toBe(201);
    expect(custRes.body.id).toBeDefined();
    expect(custRes.body.name).toBe('Zenith Logistics Ltd');

    // Host PC immediately verifies the Customer is in the shared database
    const verifyCust = await makeHttpRequest(
      'GET',
      `/api/companies/${testCompanyId}/customers?search=Zenith`,
      null,
      { Authorization: `Bearer ${hostToken}` }
    );
    expect(verifyCust.status).toBe(200);
    expect(Array.isArray(verifyCust.body)).toBe(true);
    expect(verifyCust.body.length).toBeGreaterThan(0);
    expect(verifyCust.body[0].name).toBe('Zenith Logistics Ltd');
    expect(verifyCust.body[0].gstin).toBe('09AAACZ1234M1Z2');
  });

  it('6. Client Computer 2 creates an Invoice over the LAN network and Host PC verifies instant synchronization', async () => {
    // 1. Create a Product first
    const prodRes = await makeHttpRequest(
      'POST',
      `/api/companies/${testCompanyId}/products`,
      {
        name: 'Managed Switch 24G',
        unit: 'NOS',
        hsn_or_sac: '85176290',
        selling_price: '18500.00',
        purchase_price: '14000.00',
        current_stock: '50.00',
      },
      { Authorization: `Bearer ${priyaToken}` }
    );
    expect(prodRes.status).toBe(201);
    const productId = prodRes.body.id;

    // 2. Fetch Customers to get the Customer ID
    const custListRes = await makeHttpRequest(
      'GET',
      `/api/companies/${testCompanyId}/customers`,
      null,
      { Authorization: `Bearer ${priyaToken}` }
    );
    expect(custListRes.status).toBe(200);
    const customer = custListRes.body[0];

    // 3. Client Computer 2 creates an Invoice
    const invoicePayload = {
      branch_id: defaultBranchId,
      document_type: 'TAX_INVOICE',
      customer_id: customer.id,
      customer_name: customer.name,
      customer_gstin: customer.gstin,
      billing_address: customer.billing_address,
      place_of_supply_state: customer.state,
      place_of_supply_code: customer.state_code,
      invoice_date: '2026-11-21',
      items: [
        {
          item_id: productId,
          item_type: 'PRODUCT',
          item_name: 'Managed Switch 24G',
          quantity: 2,
          rate: '18500.00',
          gst_rate: 18,
          hsn_or_sac: '85176290',
        },
      ],
    };

    const invRes = await makeHttpRequest(
      'POST',
      `/api/companies/${testCompanyId}/invoices`,
      invoicePayload,
      { Authorization: `Bearer ${priyaToken}` }
    );
    expect(invRes.status).toBe(201);
    expect(invRes.body.id).toBeDefined();
    expect(invRes.body.invoice_number).toBeDefined();
    // 2 * 18,500 = 37,000 + 18% IGST (6,660) = 43,660.00
    expect(invRes.body.grand_total).toBe('43660.00');
    expect(invRes.body.created_by_device_id).toBe('pc-staff-laptop-02');
    expect(invRes.body.created_by_device_name).toBe('Priya Billing');

    // 4. Host PC immediately inspects the shared database - verifies exact match & origin
    const hostQuery = await makeHttpRequest(
      'GET',
      `/api/companies/${testCompanyId}/invoices/${invRes.body.id}`,
      null,
      { Authorization: `Bearer ${hostToken}` }
    );
    expect(hostQuery.status).toBe(200);
    expect(hostQuery.body.invoice_number).toBe(invRes.body.invoice_number);
    expect(hostQuery.body.grand_total).toBe('43660.00');
    expect(hostQuery.body.created_by_device_id).toBe('pc-staff-laptop-02');
    expect(hostQuery.body.created_by_device_name).toBe('Priya Billing');
  });

  it('7. Verifies Staff Activity report on Host PC accurately tracks Client 2 activity', async () => {
    const activityRes = await makeHttpRequest(
      'GET',
      `/api/companies/${testCompanyId}/reports/staff-activity`,
      null,
      { Authorization: `Bearer ${hostToken}` }
    );
    expect(activityRes.status).toBe(200);
    const activityList = activityRes.body;
    expect(Array.isArray(activityList)).toBe(true);

    const priyaActivity = activityList.find(
      (a: any) => a.device_id === 'pc-staff-laptop-02' || a.device_name === 'Priya Billing'
    );
    expect(priyaActivity).toBeDefined();
    expect(Number(priyaActivity.invoices_count)).toBe(1);
    expect(parseFloat(priyaActivity.invoices_total)).toBe(43660.0);
  });

  it('8. Two registered client PCs can write concurrently and the host reads both saved records', async () => {
    const writes = await Promise.all([
      makeHttpRequest('POST', `/api/companies/${testCompanyId}/customers`, {
        name: 'Concurrent Client One Ltd', state: 'Telangana', state_code: '36',
      }, { Authorization: `Bearer ${priyaToken}` }),
      makeHttpRequest('POST', `/api/companies/${testCompanyId}/customers`, {
        name: 'Concurrent Client Two Ltd', state: 'Kerala', state_code: '32',
      }, { Authorization: `Bearer ${anikaToken}` }),
    ]);

    expect(writes.map((result) => result.status)).toEqual([201, 201]);
    const hostRead = await makeHttpRequest(
      'GET',
      `/api/companies/${testCompanyId}/customers`,
      null,
      { Authorization: `Bearer ${hostToken}` }
    );
    const names = hostRead.body.map((row: any) => row.name);
    expect(names).toContain('Concurrent Client One Ltd');
    expect(names).toContain('Concurrent Client Two Ltd');
  });

  it('9. LAN clients receive real-time change notifications after host writes', async () => {
    const responsePromise = new Promise<{ req: http.ClientRequest; event: Promise<string> }>((resolve, reject) => {
      const req = http.get(`${HOST_BASE}/api/realtime-sync?token=${encodeURIComponent(priyaToken)}`, (res) => {
        let buffer = '';
        let connected = false;
        let eventResolve: (value: string) => void = () => {};
        const event = new Promise<string>((eventDone) => { eventResolve = eventDone; });
        res.on('data', (chunk) => {
          buffer += chunk.toString();
          if (!connected && buffer.includes('"type":"connected"')) {
            connected = true;
            resolve({ req, event });
          }
          for (const line of buffer.split(/\r?\n/)) {
            if (!line.startsWith('data: ')) continue;
            const payload = line.slice(6);
            try {
              const parsed = JSON.parse(payload);
              if (parsed.type === 'data-changed' && parsed.entity === 'customers') {
                eventResolve(payload);
              }
            } catch {
              // Ignore a partial SSE line until the next chunk arrives.
            }
          }
        });
      });
      req.setTimeout(5000, () => reject(new Error('Timed out waiting for LAN realtime stream.')));
      req.on('error', reject);
    });

    const stream = await responsePromise;
    const created = await makeHttpRequest('POST', `/api/companies/${testCompanyId}/customers`, {
      name: 'Realtime Transfer Check Ltd', state: 'Telangana', state_code: '36',
    }, { Authorization: `Bearer ${hostToken}` });
    expect(created.status).toBe(201);
    const notification = await Promise.race([
      stream.event,
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error('No realtime change notification arrived.')), 5000)),
    ]);
    expect(notification).toContain('"entity":"customers"');
    stream.req.destroy();
  });

  it('10. An unauthenticated client is blocked from protected workstation endpoints', async () => {
    const response = await makeHttpRequest('GET', '/api/workstations/me', null, {
      'x-eim-device-id': 'pc-unassigned-demo',
      'x-eim-device-name': 'Temporary Demo PC',
      'x-eim-staff-name': 'Temporary Demo Staff',
    });
    expect(response.status).toBe(401);
  });
});
