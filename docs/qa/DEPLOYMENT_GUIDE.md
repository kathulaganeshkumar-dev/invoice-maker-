# Deployment Guide — Central Server & Employee Desktop Clients

## 1. Architecture Overview
`Employee Desktop App (Electron, LAN_CLIENT)` → `Office LAN or Tailscale (100.64.0.0/10)` → `Central Server Backend (Express :4200)` → `Central Database (PostgreSQL for 25–50 users, or SQLite WAL for 1–10 users)`

## 2. Central Office Server Setup
1. Install **Enterprise Management Setup 2.0.0.exe** on the Central Office Server PC.
2. Launch the app and complete the **First-Time Setup Wizard** to create the Super Admin (`ADMIN`) account.
3. For **1–10 employees**: Default SQLite WAL (`%APPDATA%/enterprise-invoice-manager/data/invoice_manager.sqlite3`) is ready out of the box.
4. For **25–50 employees**: Install PostgreSQL 15+ locally on the server, create database `invoice_manager`, and configure `PGHOST=127.0.0.1`, `PGPORT=5432`, `PGDATABASE=invoice_manager`, `PGUSER`, `PGPASSWORD` (or configure via Settings → Database).
5. Open **Windows Defender Firewall** inbound TCP port `4200` on Private/Tailscale profiles only (never expose port `4200` or `5432` to the public internet).

## 3. Tailscale Remote Access (Recommended)
1. Install Tailscale on the Central Office Server and each remote Employee PC.
2. Approve all devices in the Tailscale Admin Console and apply **Tailscale Grants** restricting TCP port `4200` on the office server exclusively to authorized employee devices.
3. On each Employee PC, select **Staff / LAN Client** mode and enter the server's **Tailscale IP** (`100.x.x.x`) and port `4200` (broadcast LAN discovery does not traverse Tailscale).
4. Each employee must log in with their own individual username and password.
