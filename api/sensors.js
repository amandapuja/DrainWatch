// No Vercel database/broker is installed by default. Never return static named field nodes as live.
export default function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method&&req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({status:'error',message:'Metode tidak didukung.'});}
  if(req.query?.mode!=='training')return res.status(200).json({status:'unconfigured',data_mode:'none',source:null,timestamp:null,summary:{total_sensors:0,critical_count:0,warning_count:0,normal_count:0},sensors:[],message:'Tidak ada koneksi sensor di Vercel. Hubungkan ESP32, broker MQTT WSS, atau backend HTTPS pada workspace IoT.'});
  const sensors=[30,62,88].map((level,i)=>({id:`TRAINING-0${i+1}`,location:'Lokasi fiktif untuk latihan sintetis',zone:'Latihan',level,status:level>=80?'critical':level>=50?'warning':'normal',flow:null,blockage:null,temp:null,ph:null,turb:null,time:'Latihan sintetis — bukan pengukuran',source:'simulated',timestamp:null}));
  return res.status(200).json({status:'success',data_mode:'training',source:'simulated',timestamp:null,summary:{total_sensors:sensors.length,critical_count:1,warning_count:1,normal_count:1},sensors,disclaimer:'Data latihan sintetis, bukan sensor lapangan. Tidak ada koordinat, waktu pengukuran, atau nilai kimia buatan.'});
}
