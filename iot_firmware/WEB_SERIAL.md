# DrainWatch V4 IoT langsung melalui website (prototipe)

## USB tanpa backend lokal

1. Siapkan ESP32 dan sensor ultrasonik sesuai rancangan/rating perangkat. Ukur jarak sensor pemasangan ke dasar saluran secara fisik. Kalibrasi ini menentukan tinggi air = kedalaman terukur − jarak ke permukaan. Jangan gunakan nilai contoh 120 cm jika tidak sesuai.
2. Ubah `TOTAL_DRAIN_DEPTH_CM` pada sketch Arduino atau `TOTAL_DEPTH_CM` pada MicroPython sesuai hasil pengukuran; konfirmasi `CALIBRATION_CONFIRMED=true` / `True` hanya setelah pengukuran. Atur `SENSOR_ID` dan `SENSOR_LOCATION`. Firmware tidak mengirim nilai saat belum dikalibrasi atau gema tidak valid.
3. Upload sketch melalui Arduino IDE (ESP32, PubSubClient, ArduinoJson) atau file MicroPython ke board. Mode USB tidak memerlukan broker, Wi-Fi, atau pustaka `umqtt.simple` di MicroPython. Relay tidak diaktifkan secara otomatis. Tidak ada klaim pengujian fisik dalam dokumen ini.
4. Buka halaman HTTPS DrainWatch (Chrome atau Edge desktop kompatibel). Gunakan kabel USB data, tutup Serial Monitor Arduino/REPL lain yang sedang memakai port, lalu tekan **Hubungkan perangkat** dan pilih port board. USB permission diberikan oleh browser; port 115200 baud. ESP32 mengeluarkan satu objek JSON per baris. Log non-JSON tidak dianggap telemetri.
5. Pastikan status Serial aktif dan paket masuk. Data tersebut berlabel “Perangkat (deklarasi live)” dan masih memerlukan verifikasi lapangan. Jika waktu device tidak ada, timestamp adalah waktu diterima browser; data kimia/debit lain akan kosong, bukan angka asumsi.

## MQTT langsung dari Vercel

Siapkan broker MQTT milik sendiri yang menyediakan endpoint WebSocket aman `wss://`, sertifikat TLS valid, autentikasi, dan ACL. Browser menggunakan MQTT.js 5.10.4 yang dipaketkan lokal dari npm resmi (`mqtt@5.10.4`, lisensi MIT pada `js/vendor`); pustaka hanya dimuat ketika koneksi dipilih. Tidak ada broker publik bawaan atau perintah pompa dalam antarmuka browser. Masukkan URL WSS, topik `drainwatch/sensor/+/telemetry` atau ID spesifik, serta username/password subscriber read-only. Jangan taruh kredensial pada URL; tidak disimpan oleh aplikasi. Broker harus mengizinkan origin website dan mendukung WebSocket path yang benar. Perangkat pengirim harus terhubung ke broker yang sama (firmware MQTT opsional di repositori lama menggunakan jaringan lokal, belum TLS lapangan). Topik payload harus cocok dengan `sensor_id`; retained message selalu diperlakukan sebagai arsip/stale, bukan kondisi terkini. Jika broker menolak atau koneksi belum ada, tidak ada status live palsu.

## Privasi / riwayat

Browser menyimpan maksimal 24 stream × 80 rekaman lokal, dipisah berdasarkan sumber dan ID. Ekspor CSV untuk arsip. Impor NDJSON (contohnya satu objek JSON per baris schema telemetry yang sama) dilabel “Impor / arsip”, tidak tampil sebagai live. Simulasi hanya dimulai dengan tombol eksplisit dan menggunakan lokasi fiktif serta label simulasi. Setelah 120 detik tanpa pembaruan, data disebut stale; proyeksi linier 30 menit membutuhkan minimal tiga sampel berbeda selama ≥10 detik & belum stale. Ambang 50/80 cm adalah contoh penelitian, bukan ambang banjir resmi atau model terkalibrasi.

Untuk operasional lapangan, verifikasi perangkat, listrik, pembacaan/kalibrasi, koneksi dan ACL/TLS; rencanakan keamanan, penyimpanan terpusat, dan validasi oleh pihak berwenang.
