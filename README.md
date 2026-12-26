# DrainWatch 6.1 — Observatorium Drainase

**Ruang kerja riset untuk pemantauan drainase Bojongsoang dan Bandung Raya.** Versi 6 menghadirkan landing page, profil lokal opsional, dashboard yang lebih lapang dengan ilustrasi drainase, pusat notifikasi, peta BIG, analisis foto, YOLO, IoT dan server. Situs tidak mengasumsikan ada sensor terpasang atau menampilkan angka keselamatan yang dibuat-buat.

[Website produksi](https://drainwatch-delta.vercel.app/) · [Repositori](https://github.com/amandapuja/DrainWatch)

> **Batas penggunaan:** prototipe riset; bukan layanan peringatan banjir resmi. Foto tanpa acuan tidak menentukan kedalaman air atau luas wilayah genangan fisik. Model umum bukan model banjir terkalibrasi. Gunakan otoritas setempat untuk keputusan keselamatan.

## Penggunaan website

| Halaman | Kemampuan |
|---|---|
| Landing & profil | Buka dashboard langsung sebagai tamu, atau buat profil email/password lokal dengan PBKDF2-SHA256 dan salt acak. Profil ini bukan autentikasi cloud atau kontrol akses backend; tanpa sinkronisasi lintas perangkat. |
| Ringkasan | Model cuaca Open-Meteo, prakiraan hujan per jam, status foto dan node browser, peta interaktif Rupabumi Indonesia (BIG RBI 2019); tidak mengklaim kondisi banjir real-time |
| Analisis foto | Unggah foto lokal, hitung persentase piksel kandidat air/area anotasi, overlay, kalibrasi panjang dengan acuan pada bidang yang sama; hasil citra divalidasi pengguna |
| Deteksi YOLO | Web Worker YOLO11n MIRA EXP-017 untuk lima kelas sampah (plastik, kertas, logam, kaca, trash); YOLOX umum sebagai pilihan terpisah. Kotak dan confidence berasal dari model; indikasi sumbatan berbasis cakupan bbox pada ROI yang dipilih, bukan klasifikasi hidrolik |
| Sensor IoT | Web Serial untuk ESP32 USB, MQTT WSS yang dikonfigurasi operator, riwayat lokal, data usang, impor/ekspor dan simulasi eksplisit. Tidak ada broker publik default atau kontrol pompa fisik |
| Server terhubung | FastAPI + SQLite + MQTT/HTTP dan worker YOLOv8 Python tetap tersedia jika tim membutuhkan backend persisten/terpercaya |

### Foto dan pengukuran

1. Buka **Analisis foto**, pilih gambar (tidak diunggah ke server). Model segmentasi umum bila tersedia menandai kandidat air; periksa secara visual dan gunakan anotasi/manual ROI jika perlu.
2. Luas dihitung sebagai piksel mask dibagi piksel yang dianalisis. Ini **bukan** luas banjir sebenarnya dalam m² atau kedalaman sungai. Bayangan, pantulan, air normal dan permukaan basah dapat membingungkan model.
3. Jika memakai kalibrasi, pilih referensi ukuran diketahui yang tampak pada bidang dan perspektif sama. Hasil hanya perkiraan panjang yang terlihat. Jangan pakai ukuran foto tanpa acuan untuk keselamatan.
4. Tab **Deteksi YOLO** menggunakan model MIRA khusus sampah; opsi YOLOX umum tersedia sebagai model terpisah. Kotak tidak otomatis membuktikan sumbatan fisik atau risiko banjir. Model untuk kelas spesifik drainase memerlukan data latih dan evaluasi terpisah.

### IoT langsung di website

- Chrome/Edge desktop dengan HTTPS, ESP32, kabel USB data dan izin Web Serial: gunakan panduan firmware [WEB_SERIAL.md](iot_firmware/WEB_SERIAL.md). Firmware harus dikalibrasi terhadap kedalaman saluran aktual. Tidak ada pengukuran jika perangkat belum mengirim.
- Untuk sensor jaringan gunakan broker MQTT yang **mendukung WSS**, dikelola tim, TLS+autentikasi dan ACL subscribe. Masukkan URL/topik/kredensial di browser; kredensial tidak disimpan. Website tidak menyediakan broker atau sensor fisik secara otomatis. Riwayat browser lokal hilang bila data situs dibersihkan dan tidak disinkronkan lintas perangkat.
- Gunakan simulasi eksplisit hanya untuk demo; setiap sumber dicatat dan tidak dicampur dengan pengukuran perangkat.

## Menjalankan dan menguji

```bash
npm ci
npm run build
npx serve public
npm test
```

Buka URL localhost yang ditampilkan (landing page /; dashboard /dashboard.html atau /dashboard pada Vercel) (akses kamera/serial memerlukan HTTPS atau localhost dan izin pengguna). API cuaca pada Vercel memperoleh keluaran model Open-Meteo; data fisik sensor dan kamera membutuhkan perangkat. Build menyalin ONNX Runtime Web 1.20.1 ke origin situs dan mencoba mengunduh bobot YOLOX umum Apache-2.0 terverifikasi SHA256 sebagai cadangan. Bobot MIRA khusus sampah diambil secara langsung dari penerbit, tidak didistribusikan ulang; ekspor model mencantumkan AGPL-3.0. SegFormer adalah model riset/nonkomersial sesuai lisensi. Jika aset tidak tersedia, UI melaporkan kegagalan, bukan hasil fiktif. Lisensi dan dokumentasi model/fitur dapat dilihat di sumber modul dan panduan terkait. Gunakan model riset hanya sesuai lisensi.

## Backend opsional (V3 tetap kompatibel)

```bash
python -m venv .venv
python -m pip install -r backend/requirements.txt
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
python simulator_iot.py --seed 42 --cycles 6 --interval 2
```

Jalankan simulator pada terminal terpisah; datanya berlabel simulasi. Buka **Server terhubung** dan masukkan origin backend (kosong jika sama). Untuk worker Python di terminal lain:

```bash
python -m pip install -r cv_engine/requirements.txt
python -m cv_engine.stream_worker --demo --fps 10
python -m cv_engine.stream_worker 0 CAM-01 --model yolov8n.pt
```

Dokumentasi [backend](backend/README.md) dan [CV worker](cv_engine/README.md). Jangan ekspos backend/stream/ingest/pompa ke publik tanpa autentikasi reverse proxy, TLS, ACL per node, backup, kalibrasi, dan supervisi. Kontrol pompa fisik tidak tersedia di web langsung. Vercel serverless tidak menjalankan broker, FastAPI, SQLite persisten atau proses Python kontinu; website memakai browser worker dan koneksi langsung perangkat apabila didukung.

## Deployment

Vercel terhubung ke GitHub `main`, Framework Preset **Other**. Static HTML/CSS/JavaScript dibangun ke `public/` (landing.html sebagai index, dashboard sebagai dashboard.html) dengan `npm run build`; fungsi `api/` tetap serverless. Peta RBI resmi BIG memakai tile layanan publik dengan atribusi yang terlihat. `vercel.json` menetapkan pembatasan kamera/mikrofon/geolokasi/serial. Aset gambar pengguna tidak dikirim ke API cuaca atau endpoint model. Notifikasi browser bersifat opsional saat dashboard terbuka; bukan layanan peringatan darurat atau background push. Data uji tidak dianggap pengukuran lapangan.

## Sumber model dan peta

- [BIG: Peta Rupabumi Indonesia](https://geoservices.big.go.id/rbi/rest/services/BASEMAP/Rupabumi_Indonesia/MapServer), RBI 2019, Web Mercator. Peta dasar, bukan peta risiko banjir aktual.
- [MIRA-AI EXP-017](https://huggingface.co/Jeremy341/MIRA-AI/tree/77320d9f5f0b2bfe42ad8ef9b469052c023fd175), model YOLO11n khusus sampah ditarik langsung dari revisi yang dipin dan diverifikasi checksum; ekspor menyebut AGPL-3.0. Tidak ada klaim nilai mAP untuk drainase setempat.
- [YOLOX](https://github.com/Megvii-BaseDetection/YOLOX) Apache-2.0, model umum sebagai opsi terpisah; [ONNX Runtime Web](https://onnxruntime.ai/docs/) MIT.

## Uji dan batasan

- `npm test` untuk unit/DOM regression dan algoritme browser.
- `PYTHONPATH=backend python -m unittest discover -s backend/tests -v` untuk backend setelah pemasangan dev requirements.
- `python -m unittest discover -s cv_engine/tests -v` untuk worker Python dengan dependensi sesuai panduan.
- Uji model umum, indikator berbasis piksel, simulasi, dan pengujian kode **tidak** sama dengan validasi banjir lapangan, mAP model khusus, atau akurasi kedalaman air. Perangkat nyata, broker milik tim, kondisi cuaca dan pencahayaan lapangan memerlukan pengujian lanjut.

---
DrainWatch Research Project · Telkom University

## Yang baru di V6

- Landing page dengan akses tamu langsung dan profil lokal opsional; dashboard dapat dibuka di `/dashboard`.
- Pusat peringatan di browser mengevaluasi data cuaca model terkini dan data perangkat yang segar dari koneksi aktif. Tombol **Uji notifikasi** hanya memeriksa tampilan notifikasi, bukan menciptakan peringatan lapangan.
- Detektor sampah menyediakan tiga contoh foto berlisensi dan menyimpan bobot model yang telah diverifikasi di cache browser setelah unduhan pertama. Jika unduhan eksternal gagal, pengguna dapat mengimpor berkas ONNX asli dari penerbit; checksum tetap diperiksa. Cache dapat dihapus melalui panel model.
- Status platform Vercel dan status sambungan perangkat dipantau secara terpisah. Tidak ada data pengukuran dari server yang belum terhubung.
- **Sensor IoT → Rekaman pengukuran USGS** menyediakan 73 pengamatan *gage height* asli (Whiteoak Bayou, Texas, AS, 2–3 Mei 2024 UTC; datum dalam ft). Putar data arsip bertahap atau muat sekaligus tanpa alat. Sumber: [USGS station 08074500](https://waterdata.usgs.gov/monitoring-location/USGS-08074500/), [data dan metadata](assets/datasets/usgs-whiteoak-gage-20240502.json). Data ini bukan kondisi terkini Bandung dan tidak memicu peringatan lapangan.
- Untuk jaringan, panel Sensor IoT mendukung pembacaan REST melalui HTTPS dengan token baca terpisah, serta MQTT WSS/USB. Server FastAPI privat harus berjalan dan dikonfigurasi dengan asal web yang diizinkan. Vercel bukan broker atau penyimpanan telemetri persisten.

## V6.1 — koneksi siap diuji

- **Server terhubung**: pilih server DrainWatch bawaan (alamat origin website, tanpa token) untuk menguji akses API publik. Sumber pengukurannya adalah stasiun USGS Whiteoak Bayou, Texas, AS, dengan gage height dalam ft terhadap datum stasiun; tampilkan waktu pengamatan dan status kesegaran. Tidak menganggap pengukuran ini sebagai data drainase Bandung. Data resmi setempat dapat diperiksa pada [BBWS Citarum FFWS](https://ffws-bbwscitarum.id/page/waterlevel/waterlevel).
- **Sensor IoT → Uji koneksi MQTT**: protokol MQTT WSS diuji melalui broker publik yang memang disediakan untuk pengujian. Setiap klik memakai topik acak unik dan sebuah paket uji non-retained, lalu memeriksa balasan yang tepat dan memutus koneksi. Tidak ada data pengukuran, gambar, kredensial privat atau lokasi yang dikirim. Broker publik tidak digunakan untuk telemetri lapangan; gunakan broker privat untuk ESP32.
- Keterangan cara membaca bounding box dipersingkat pada panel deteksi, dan detail metode berada di Panduan.
