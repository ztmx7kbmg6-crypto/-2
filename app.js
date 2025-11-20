/* app.js - iOS-friendly Bike Speedometer (static, PWA-ready)
   - Designed to be deployed to GitHub Pages / Netlify / Vercel (HTTPS required)
   - Provides a Start button to request Geolocation permission and a separate button to request DeviceMotion on iOS.
   - Throttles GPS updates to ~2s for stability on iOS.
*/
(function(){
  const MAX_SPEED_KMH_LIMIT = 24;
  const BATTERY_AH = 8.5;
  const NOMINAL_VOLT = 36;
  const NOMINAL_RANGE_KM = 60;
  const DEFAULT_MASS = 85;
  const MAX_MOTOR_W = 250;

  const el = id => document.getElementById(id);
  const els = {
    speed: el('speed'),
    voltage: el('voltage'),
    soc: el('soc'),
    range: el('range'),
    motorPower: el('motor-power'),
    motorTemp: el('motor-temp'),
    brakeFront: el('brake-front-temp'),
    brakeRear: el('brake-rear-temp'),
    rideTime: el('ride-time'),
    distance: el('distance'),
    startRide: el('start-ride'),
    motionPerm: el('motion-perm'),
    turboBtn: el('turbo-btn'),
    turboCount: el('turbo-count'),
    modeBtns: Array.from(document.querySelectorAll('.mode-btn')),
    map: el('map'),
    batteryFill: el('battery-fill'),
    warnings: el('warnings'),
    modeLine: el('mode-line'),
    lightToggle: el('light-toggle'),
    powerBtn: el('power-btn'),
    clock: el('clock'),
    temp: el('temp'),
    searchBox: el('search-box')
  };

  let state = {
    lastPos: null,
    distance: 0,
    speedKmh: 0,
    maxSpeed: 0,
    avgSpeed: 0,
    startTime: null,
    movingTimeSec: 0,
    soc: 100,
    voltage: NOMINAL_VOLT,
    motorPower: 0,
    motorTemp: 30,
    brakeFrontTemp: 30,
    brakeRearTemp: 30,
    turboRemaining: 0,
    mode: 'normal',
    deviceMotionAvailable: false
  };

  // --- Map setup (Leaflet global L) ---
  const map = L.map(els.map, {zoomControl:false}).setView([35.68,139.76], 13);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map);
  const marker = L.marker([0,0]).addTo(map);
  let destMarker = null;
  let routeLine = null;

  map.on('click', (e)=>{
    if(destMarker) map.removeLayer(destMarker);
    destMarker = L.marker(e.latlng).addTo(map);
    drawRoute(e.latlng);
  });

  function drawRoute(latlng){
    if(routeLine) map.removeLayer(routeLine);
    const cur = state.lastPos ? [state.lastPos.coords.latitude, state.lastPos.coords.longitude] : map.getCenter();
    routeLine = L.polyline([cur, [latlng.lat, latlng.lng]], {color:'#2b9aef'}).addTo(map);
    const d = map.distance(cur, [latlng.lat, latlng.lng]) / 1000;
    els.searchBox.value = `目的地まで約 ${d.toFixed(2)} km（直線）`;
  }

  // --- Geolocation with throttling for iOS stability ---
  let watchId = null;
  let lastUpdate = 0;
  function startGeolocation(){
    if(!('geolocation' in navigator)){
      alert('位置情報が使えません');
      return;
    }
    if(watchId) return;
    watchId = navigator.geolocation.watchPosition(onPos, onGeoErr, {enableHighAccuracy:true, maximumAge:1500, timeout:10000});
  }

  function onGeoErr(e){
    console.warn('geo err', e);
    els.warnings.textContent = '位置情報エラー';
  }

  function onPos(p){
    const now = Date.now();
    // throttle updates to ~2s to avoid iOS instability
    if(now - lastUpdate < 1800) return;
    lastUpdate = now;

    if(!state.startTime) state.startTime = now;
    const coords = p.coords;
    map.setView([coords.latitude, coords.longitude]);
    marker.setLatLng([coords.latitude, coords.longitude]);
    // speed from coords.speed if available otherwise estimate
    let speedMs = coords.speed !== null ? coords.speed : 0;
    if(!coords.speed && state.lastPos){
      const dt = (now - state.lastPos.time)/1000;
      if(dt > 0){
        const dist = haversine(state.lastPos.coords.latitude,state.lastPos.coords.longitude,coords.latitude,coords.longitude);
        speedMs = dist / dt;
      }
    }
    const speedKmh = speedMs * 3.6;
    // distance accumulate
    if(state.lastPos){
      const dkm = haversine(state.lastPos.coords.latitude,state.lastPos.coords.longitude,coords.latitude,coords.longitude)/1000;
      if(dkm > 1e-5) state.distance += dkm;
    }
    state.speedKmh = speedKmh;
    if(speedKmh > state.maxSpeed) state.maxSpeed = speedKmh;
    state.avgSpeed = (state.avgSpeed * 0.98) + (speedKmh * 0.02);
    state.movingTimeSec = Math.floor((now - state.startTime)/1000);
    // battery SOC by distance
    state.soc = Math.max(0, 100 * (1 - (state.distance / NOMINAL_RANGE_KM)));
    state.voltage = (NOMINAL_VOLT - 3) * (state.soc/100) + 3;
    // if no deviceMotion, estimate motorPower via dv/dt
    if(!state.deviceMotionAvailable){
      if(state.lastPos){
        const dt = (now - state.lastPos.time)/1000;
        const dv = Math.max(0, (speedKmh - (state.lastPos.speedKmh||0))/3.6);
        const power = DEFAULT_MASS * dv * (speedMs || 0.1);
        state.motorPower = Math.min(MAX_MOTOR_W, Math.round(power));
        if(state.speedKmh >= MAX_SPEED_KMH_LIMIT) state.motorPower = 0;
      }
    }
    simulateTemps();
    render();
    state.lastPos = {coords,time:now,speedKmh};
  }

  // haversine meters
  function haversine(lat1,lon1,lat2,lon2){
    const R=6371000;
    const toRad = v=>v*Math.PI/180;
    const dLat=toRad(lat2-lat1), dLon=toRad(lon2-lon1);
    const a=Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
    return R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
  }

  // --- DeviceMotion permission flow (iOS requires user gesture) ---
  function showMotionButtonIfNeeded(){
    if(typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function'){
      els.motionPerm.style.display = 'inline-block';
    }
  }

  els.motionPerm.addEventListener('click', async ()=>{
    try{
      const res = await DeviceMotionEvent.requestPermission();
      if(res === 'granted'){
        setupDeviceMotion();
        els.motionPerm.style.display = 'none';
      } else {
        alert('加速度センサーの許可が得られませんでした');
      }
    } catch(e){
      console.error(e);
      alert('センサー許可でエラーが発生しました');
    }
  });

  function setupDeviceMotion(){
    state.deviceMotionAvailable = true;
    let lastT = null;
    window.addEventListener('devicemotion', (ev)=>{
      const acc = ev.accelerationIncludingGravity || ev.acceleration;
      const now = Date.now();
      if(!acc) return;
      if(lastT){
        const dt = (now - lastT)/1000;
        if(dt <= 0) return;
        const a = Math.sqrt((acc.x||0)**2 + (acc.y||0)**2 + (acc.z||0)**2);
        const v = (state.speedKmh/3.6) || 0.1;
        const power = DEFAULT_MASS * a * v;
        state.motorPower = Math.min(MAX_MOTOR_W, Math.round(power));
        if(state.speedKmh >= MAX_SPEED_KMH_LIMIT) state.motorPower = 0;
      }
      lastT = now;
    }, true);
  }

  // Start button: request geolocation permission (must be user gesture on iOS)
  els.startRide.addEventListener('click', ()=>{
    startGeolocation();
    // show motion button when needed
    showMotionButtonIfNeeded();
    els.startRide.textContent = '走行中…';
    els.startRide.disabled = true;
  });

  // --- Turbo handling ---
  els.turboBtn.addEventListener('click', ()=>{
    if(state.turboRemaining>0) return;
    state.turboRemaining = 10;
    const id = setInterval(()=>{
      state.turboRemaining--;
      if(state.turboRemaining<=0){
        state.turboRemaining=0;
        clearInterval(id);
      }
      render();
    },1000);
  });

  // modes
  els.modeBtns.forEach(b=>{
    b.addEventListener('click', ()=>{
      els.modeBtns.forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      state.mode = b.dataset.mode;
      const colors = {eco:'#6aa84f',normal:'#2b9aef',sport:'#f7a400',road:'#9b59b6'};
      document.getElementById('mode-line').style.background = colors[state.mode] || '#2b9aef';
    });
  });
  document.querySelector('.mode-btn[data-mode="normal"]').classList.add('active');

  // light/power
  document.getElementById('light-toggle').addEventListener('click', ()=>{
    alert('ライトトグル（シミュレーション）');
  });
  document.getElementById('power-btn').addEventListener('click', ()=>{
    if(confirm('電源オフ（シミュレーション）しますか？')) location.reload();
  });

  // simulate temps
  function simulateTemps(){
    const ambient = 25;
    const load = state.motorPower / MAX_MOTOR_W;
    const turboBoost = state.turboRemaining>0 ? 1.5 : 1;
    state.motorTemp += (1 + 40*load*turboBoost) * 0.01;
    const brakingHeat = Math.max(0, state.speedKmh - 15) * 0.02;
    state.brakeFrontTemp += brakingHeat + 0.01;
    state.brakeRearTemp += brakingHeat*0.8 + 0.01;
    state.motorTemp -= 0.005;
    state.brakeFrontTemp -= 0.003;
    state.brakeRearTemp -= 0.003;
    state.motorTemp = Math.max(ambient, Math.min(150, state.motorTemp));
    state.brakeFrontTemp = Math.max(ambient, Math.min(300, state.brakeFrontTemp));
    state.brakeRearTemp = Math.max(ambient, Math.min(300, state.brakeRearTemp));
  }

  // render UI
  function render(){
    const sp = document.createElement('span');
    els.speed.textContent = state.speedKmh.toFixed(1) + ' ';
    const small = document.createElement('small');
    small.textContent = 'km/h';
    els.speed.appendChild(small);

    els.soc.textContent = Math.round(state.soc);
    els.range.textContent = (Math.max(0, NOMINAL_RANGE_KM * (state.soc/100))).toFixed(1);
    els.voltage.textContent = state.voltage.toFixed(1) + ' V';
    els.motorPower.textContent = state.motorPower + ' W';
    els.motorTemp.textContent = state.motorTemp.toFixed(1) + ' °C';
    els.brakeFront.textContent = state.brakeFrontTemp.toFixed(1) + ' °C';
    els.brakeRear.textContent = state.brakeRearTemp.toFixed(1) + ' °C';
    els.rideTime.textContent = formatTime(state.movingTimeSec);
    els.distance.textContent = state.distance.toFixed(2) + ' km';
    els.batteryFill.style.width = state.soc + '%';

    const warns = [];
    if(state.motorTemp > 80) warns.push('モーター高温');
    if(state.brakeFrontTemp > 120 || state.brakeRearTemp > 120) warns.push('ブレーキ過熱');
    if(state.soc < 10) warns.push('バッテリー残量少ない');
    document.getElementById('warnings').textContent = warns.length ? warns.join(' / ') : '正常';

    const colors = {eco:'#6aa84f',normal:'#2b9aef',sport:'#f7a400',road:'#9b59b6',turbo:'#ff5252'};
    const modeColor = state.turboRemaining>0 ? colors['turbo'] : (colors[state.mode] || '#2b9aef');
    document.getElementById('battery-fill').style.background = 'linear-gradient(90deg,' + modeColor + ', #6ea8fe)';
    document.getElementById('mode-line').style.background = modeColor;
    els.turboCount.textContent = state.turboRemaining>0 ? String(state.turboRemaining).padStart(2,'0') : '--';

    // clock/temp
    const d = new Date();
    els.clock.textContent = d.toLocaleTimeString();
    els.temp.textContent = (20 + Math.sin(d.getTime()/3600000)*3).toFixed(1) + ' °C';
  }

  function formatTime(sec){
    if(!sec) return '00:00:00';
    const h = String(Math.floor(sec/3600)).padStart(2,'0');
    const m = String(Math.floor((sec%3600)/60)).padStart(2,'0');
    const s = String(sec%60).padStart(2,'0');
    return h+':'+m+':'+s;
  }

  // background drain / periodic logic
  setInterval(()=>{
    if(state.speedKmh >= MAX_SPEED_KMH_LIMIT) state.motorPower = 0;
    const drainW = state.motorPower * (state.turboRemaining>0 ? 1.5 : 1);
    const ahPerSec = drainW / (state.voltage * 3600 || (NOMINAL_VOLT*3600));
    const usedSoc = (ahPerSec / BATTERY_AH) * 100;
    state.soc = Math.max(0, state.soc - usedSoc);
    state.voltage = (NOMINAL_VOLT - 3) * (state.soc/100) + 3;
    render();
  },1000);

  // attempt to auto-enable motion button when appropriate
  showMotionButtonIfNeeded();
  render();

  // Register service worker for offline (optional)
  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('/sw.js').catch(()=>{});
  }
})();