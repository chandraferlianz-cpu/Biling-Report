# =============================================================================
# Script Konfigurasi MikroTik RouterOS v7 untuk Biling-Report
# =============================================================================
# 1. Mengaktifkan REST API (www-ssl / www) & user API khusus billing
# 2. Membuat IP Pool & PPP Profile "ISOLIR"
# 3. Membuat Firewall Filter & NAT Redirect halaman isolir ke server billing
#
# SESUAIKAN:
# - IP Server Billing: 10.10.10.2 (ganti dengan IP/VPN server billing Anda)
# - Password user api-billing
# =============================================================================

# 1. Buat Group & User Khusus Billing (Minimal Privilege)
/user group add name=billing-api policy=read,write,api,rest-api,sensitive,!ftp,!reboot,!policy,!test,!winbox,!password,!sniff,!romon
/user add name=billing-api group=billing-api password="GANTI_PASSWORD_KUAT_DISINI" comment="Akun Sinkronisasi Biling-Report"

# 2. Aktifkan Service REST API (RouterOS v7 menggunakan www / www-ssl)
/ip service set www disabled=no port=80 address=10.10.10.0/24,192.168.88.0/24
# Disarankan memakai HTTPS (www-ssl) dengan sertifikat TLS:
# /ip service set www-ssl disabled=no port=443 certificate=router-cert address=10.10.10.0/24

# 3. Buat IP Pool Khusus Pelanggan Terisolir
/ip pool add name=POOL-ISOLIR ranges=10.99.0.2-10.99.255.254

# 4. Buat PPP Profile ISOLIR (Bandwidth dibatasi kecil hanya untuk akses halaman bayar)
/ppp profile add name=ISOLIR local-address=10.99.0.1 remote-address=POOL-ISOLIR \
    rate-limit="512k/512k" dns-server=8.8.8.8,1.1.1.1 \
    comment="Profile Isolir Otomatis Biling-Report"

# 5. Address List Tujuan yang Tetap Diizinkan Saat Isolir (Server Billing & Payment Gateway)
/ip firewall address-list add list=ALLOWED-ISOLIR address=10.10.10.2 comment="IP Server Billing"
# Tambahkan domain Payment Gateway jika diperlukan (RouterOS v7 mendukung FQDN di address-list):
/ip firewall address-list add list=ALLOWED-ISOLIR address=tripay.co.id comment="Payment Gateway Tripay"
/ip firewall address-list add list=ALLOWED-ISOLIR address=app.midtrans.com comment="Payment Gateway Midtrans"

# 6. Firewall Filter: Blokir akses internet pelanggan POOL-ISOLIR kecuali DNS & ALLOWED-ISOLIR
/ip firewall filter add chain=forward src-address=10.99.0.0/16 dst-address-list=ALLOWED-ISOLIR action=accept comment="Isolir: Izinkan ke server billing & PG"
/ip firewall filter add chain=forward src-address=10.99.0.0/16 protocol=udp dst-port=53 action=accept comment="Isolir: Izinkan DNS UDP"
/ip firewall filter add chain=forward src-address=10.99.0.0/16 protocol=tcp dst-port=53 action=accept comment="Isolir: Izinkan DNS TCP"
/ip firewall filter add chain=forward src-address=10.99.0.0/16 action=drop comment="Isolir: Drop trafik internet lainnya"

# 7. NAT Redirect HTTP ke Halaman Info Isolir / Portal Billing (Opsional)
/ip firewall nat add chain=dstnat src-address=10.99.0.0/16 dst-address-list=!ALLOWED-ISOLIR \
    protocol=tcp dst-port=80 action=dst-nat to-addresses=10.10.10.2 to-ports=3000 \
    comment="Redirect pelanggan terisolir ke halaman billing"
