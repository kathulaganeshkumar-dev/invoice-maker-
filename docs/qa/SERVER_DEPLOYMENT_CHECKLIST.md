# Server Deployment & Cutover Checklist

- [ ] Central Office Server hardware provisioned (Windows 10/11 or Windows Server, UPS recommended).
- [ ] PostgreSQL 15+ installed and configured if supporting 25–50 simultaneous employees.
- [ ] `Enterprise Management Setup 2.0.0.exe` (rebuilt from `qa-release-audit` after final sign-off) installed on Central Server.
- [ ] Windows Firewall inbound rule created for **TCP 4200** (Private + Tailscale interfaces only; Public blocked).
- [ ] Tailscale installed, devices approved, and Grants policy scoped to `server:4200`.
- [ ] First-Time Setup Wizard completed; Super Admin credentials stored securely in password manager.
- [ ] Individual employee accounts (`BILLING`, `ACCOUNTS`, `WAREHOUSE`, `MANAGER`, `VIEWER`) created and tested.
- [ ] Daily automated rolling backup enabled and backup folder verified on local/secondary drive.
- [ ] Test LAN_CLIENT connection from 1 office LAN PC and 1 Tailscale remote PC.
- [ ] Test server disconnect -> confirm client blocks mutations -> restart server -> confirm automatic recovery.
