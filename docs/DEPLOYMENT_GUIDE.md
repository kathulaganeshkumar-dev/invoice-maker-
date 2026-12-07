# Enterprise Management 2.0.0 — Central Server, VPN & Employee Deployment Guide

## 1. Windows 11 Pro Central Host Server Setup
1. **Permanent Private LAN IP (DHCP Reservation)**:
   - On your office router, reserve a static private LAN IPv4 (e.g., `192.168.1.10`) for the Host PC's MAC address. Do not assign a public static IP directly to the Windows Ethernet adapter.
2. **Install Enterprise Management 2.0.0**:
   - Install the Windows desktop package on the Host PC and launch it once to create your **Host Administrator** account.
3. **Windows Firewall Rules (Least Privilege)**:
   - Allow inbound TCP port `4200` (or `443` if using an HTTPS reverse proxy such as Caddy or IIS) **only** on Private/Domain or VPN profiles.
   - **Never** open SQLite/PostgreSQL database ports (`5432`) to the public internet.
4. **Automatic Startup & Crash Recovery**:
   - Run the backend (`node dist-server/index.js`) as a supervised Windows Service using **NSSM** or Windows **Task Scheduler** (`At startup`, `Restart on failure every 1 minute`).
5. **Backups**:
   - Automated rolling backups run every 30 minutes (`data/backups/`) plus pre-migration snapshots. Configure an external/secondary backup folder in **Settings → Backup & Restore**.

## 2. Private VPN Setup (Office + Remote Employees)
1. Install **Tailscale** (or WireGuard) on the Windows 11 Pro Host PC and sign in with your company Tailscale account.
2. Note the Host PC's stable Tailscale IP (e.g., `100.x.y.z`) or MagicDNS hostname.
3. In **Employees & Monitor → Central Server Config**, set:
   - **Connection Mode**: `Private VPN (Tailscale / WireGuard)`
   - **Server Hostname / IP**: Your Host PC's Tailscale IP or MagicDNS name
   - **API Port**: `4200` (or `443` with HTTPS)
4. Click **Test Endpoint & DB Health** → **Save Central Server Configuration**.

## 3. Employee Computer Provisioning Checklist
Prepare each company laptop/desktop once before handing it to the employee:
- [ ] Install Windows updates and company antivirus.
- [ ] Install **Enterprise Management 2.0.0** (`Enterprise Management Setup 2.0.0.exe`).
- [ ] Install and enroll the **Tailscale / WireGuard** VPN client (for remote access).
- [ ] Open Enterprise Management → click the **gear icon** on the Login Screen → enter the Host Server's LAN/VPN hostname or IP → click **Save & Test Host**.
- [ ] Create the employee's individual **Username**, **Password**, **Role**, and **Permissions** on the Host under **Employees & Monitor**.
- [ ] Verify the employee can sign in, see `SYNCHRONIZED`, and access only their permitted modules.

## 4. Future Public Static IP + Company DNS Activation
When you purchase a permanent public static IPv4 from your ISP:
1. Assign the public static IP to your **office router WAN interface** or **VPN gateway**.
2. Point a company DNS `A` record (e.g., `erp.yourcompany.com`) to that static IP.
3. Configure HTTPS/TLS termination (e.g., Caddy or IIS reverse proxy on port `443` forwarding to `127.0.0.1:4200`).
4. In **Employees & Monitor → Central Server Config**, update **Connection Mode** to `Public Static IP / Company DNS (HTTPS)`, set **Server DNS Hostname** to `erp.yourcompany.com`, **Protocol** to `HTTPS`, and **Port** to `443`.
5. Connected employee installations automatically cache and validate the updated configuration without reinstalling software.
