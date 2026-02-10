import React, { useState, useEffect, useRef } from 'react';
// NOTE: MQTT websocket was removed. We poll the backend `/api/latest` instead.
import Plot from 'react-plotly.js';
import { TransformWrapper, TransformComponent, useControls } from "react-zoom-pan-pinch";
import { 
  Zap, Activity, AlertOctagon, Layers, Thermometer, 
  Wifi, WifiOff, Plus, Minus, RotateCcw, LayoutDashboard,
  Droplets, MapPin, Edit3, Move, Trash2, Type, Clock, Calendar, Filter
} from 'lucide-react';
import './App.css'; 

// --- CONFIGURATION ---
const API_URL = 'http://localhost:5000/api';
const POLL_INTERVAL = 2000; // ms for polling `/api/latest`
const IMAGE_URL = '/layout04.png';
const TEMP_THRESHOLD = 34.0;
const HUM_THRESHOLD = 80;

// --- DEPARTMENT LOGIC ---
const getDeptInfo = (id) => {
  if (!id) return { name: 'Other', color: '#64748b', prefix: 'none' };
  const prefix = id.split('-')[0].toLowerCase();
  switch (prefix) {
    case 'sp': return { name: 'Spinning', color: '#06b6d4', prefix: 'sp' }; // Cyan/Blue
    case 'wv': return { name: 'Weaving', color: '#f59e0b', prefix: 'wv' };  // Orange
    case 'dy': return { name: 'Drying', color: '#8b5cf6', prefix: 'dy' };  // Purple
    case 'qc': return { name: 'Quality', color: '#10b981', prefix: 'qc' }; // Green
    default: return { name: 'Other', color: '#64748b', prefix: 'none' };   // Grey
  }
};

// --- COMPONENTS ---
const FloatingControls = ({ mode, setMode }) => {
  const { zoomIn, zoomOut, resetTransform } = useControls();
  return (
    <div className="floating-controls">
      <button className={`ctrl-btn ${mode === 'add' ? 'active' : ''}`} onClick={() => setMode(mode === 'add' ? 'view' : 'add')} title="Add Device Mode">
        <MapPin size={20} />
      </button>
      <button className={`ctrl-btn ${mode === 'edit' || mode === 'move' ? 'warn' : ''}`} onClick={() => setMode(mode === 'edit' ? 'view' : 'edit')} title="Edit Mode">
        <Edit3 size={18} />
      </button>
      <div style={{height:'10px'}}></div>
      <button className="ctrl-btn" onClick={() => zoomIn()} title="Zoom In"><Plus size={20}/></button>
      <button className="ctrl-btn" onClick={() => zoomOut()} title="Zoom Out"><Minus size={20}/></button>
      <button className="ctrl-btn" onClick={() => resetTransform()} title="Fit Screen"><RotateCcw size={18}/></button>
    </div>
  );
};

const UniversalModal = ({ isOpen, type, title, initialValue, onClose, onSubmit, onOptionSelect }) => {
  const [value, setValue] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setValue(initialValue || '');
      if (type === 'input') setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isOpen, initialValue, type]);

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={e => e.stopPropagation()}>
        <div className="modal-header"><h3>{title}</h3></div>
        {type === 'input' && (
          <>
            <input ref={inputRef} type="text" className="modal-input" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Enter Device ID (e.g. sp-01)" onKeyDown={(e) => e.key === 'Enter' && onSubmit(value)} />
            <div className="modal-actions">
              <button className="btn-modal btn-secondary" onClick={onClose}>Cancel</button>
              <button className="btn-modal btn-primary" onClick={() => onSubmit(value)}>Save</button>
            </div>
          </>
        )}
        {type === 'menu' && (
          <div className="modal-menu-list">
              <button className="menu-btn" onClick={() => onOptionSelect('move')}><Move size={18}/> Move Position</button>
              <button className="menu-btn" onClick={() => onOptionSelect('rename')}><Type size={18}/> Rename Device</button>
              <button className="menu-btn" style={{borderColor: '#ef4444', color:'#ef4444'}} onClick={() => onOptionSelect('delete')}><Trash2 size={18}/> Delete Device</button>
              <button className="btn-modal btn-secondary" style={{marginTop:'10px'}} onClick={onClose}>Close</button>
          </div>
        )}
      </div>
    </div>
  );
};

// --- MAIN APP ---
function App() {
  const [sidebarWidth, setSidebarWidth] = useState(84);
  const [sensorPos, setSensorPos] = useState({});
  const [mode, setMode] = useState('view');
  const [movingSensorId, setMovingSensorId] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalConfig, setModalConfig] = useState({ type: 'input', title: '' });
  const [tempPos, setTempPos] = useState(null); 
  const [targetId, setTargetId] = useState(null);   

  const [sensors, setSensors] = useState({});
  const [history, setHistory] = useState({});
  const [alerts, setAlerts] = useState([]); 
  const [historyLog, setHistoryLog] = useState([]); 
  const [isConnected, setIsConnected] = useState(false);
  const [activeTab, setActiveTab] = useState('map');
  const [alertCount, setAlertCount] = useState(0);
  const [filter, setFilter] = useState('today');
  const [selectedDept, setSelectedDept] = useState('all');

  // --- API CALLS ---
  const saveLayoutToDB = (newPos) => {
    setSensorPos(newPos);
    // Try backend save, fallback to localStorage
    (async () => {
      try {
        const res = await fetch(`${API_URL}/save_layout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(newPos)
        });
        if (!res.ok) throw new Error('Save failed');
      } catch (err) {
        try { localStorage.setItem('sensor_layout', JSON.stringify(newPos)); } catch (e) {}
      }
    })();
  };

  const deleteDeviceFromDB = (id) => {
    // Try backend delete, fallback to updating local storage layout
    (async () => {
      try {
        await fetch(`${API_URL}/delete_device/${id}`, { method: 'DELETE' });
      } catch (err) {
        try {
          const stored = JSON.parse(localStorage.getItem('sensor_layout') || '{}');
          if (stored && stored[id]) { delete stored[id]; localStorage.setItem('sensor_layout', JSON.stringify(stored)); }
        } catch (e) {}
      }
    })();
  };

  useEffect(() => {
    // Try to load layout from backend, fallback to localStorage
    (async () => {
      try {
        const res = await fetch(`${API_URL}/layout`);
        if (res.ok) {
          const data = await res.json();
          if (data && Object.keys(data).length > 0) { setSensorPos(data); return; }
        }
      } catch (e) {}
      try { const stored = JSON.parse(localStorage.getItem('sensor_layout') || '{}'); if (stored && Object.keys(stored).length) setSensorPos(stored); } catch (e) {}
    })();
  }, []);

  useEffect(() => {
    // Use local historyLog (persisted) instead of backend history endpoint
    if (activeTab === 'history') {
      try { const stored = JSON.parse(localStorage.getItem('history_log') || '[]'); if (stored && stored.length) setHistoryLog(stored); } catch (e) {}
    }
  }, [activeTab, filter]);

  // --- POLLING BACKEND `/api/latest` ---
  useEffect(() => {
    let mounted = true;
    const fetchLatest = async () => {
      try {
        const res = await fetch(`${API_URL}/latest`);
        if (!res.ok) throw new Error('API error');
        const rows = await res.json();

        // rows: [{ device_id, sensor_type, value, recorded_at }, ...]
        const nowMap = {}; // aggregate per device
        rows.forEach(r => {
          const id = r.device_id;
          if (!nowMap[id]) nowMap[id] = { temp: null, hum: null, time: r.recorded_at || new Date().toISOString() };
          if (r.sensor_type === 'temperature') nowMap[id].temp = r.value;
          if (r.sensor_type === 'humidity') nowMap[id].hum = r.value;
        });

        setSensors(prev => {
          const next = { ...prev };
          Object.entries(nowMap).forEach(([id, d]) => {
            const prevVals = prev[id] || {};
            const temp = d.temp ?? prevVals.temp ?? null;
            const hum = d.hum ?? prevVals.hum ?? null;
            next[id] = { temp, hum, status: 'online' };
          });
          const count = Object.values(next).filter(s => (s.temp && s.temp > TEMP_THRESHOLD) || (s.hum && s.hum > HUM_THRESHOLD)).length;
          setAlertCount(count);
          setIsConnected(true);
          return next;
        });

        setHistory(prev => {
          const next = { ...prev };
          Object.entries(nowMap).forEach(([id, d]) => {
            const prevVals = (sensors && sensors[id]) || {};
            const temp = d.temp ?? prevVals.temp ?? null;
            const hum = d.hum ?? prevVals.hum ?? null;
            const timeStr = d.time ? new Date(d.time).toLocaleTimeString() : new Date().toLocaleTimeString();
            const arr = next[id] ? [...next[id]] : [];
            arr.push({ time: timeStr, temp, hum });
            if (arr.length > 50) arr.shift();
            next[id] = arr;
          });
          return next;
        });

        // alerts
        const now = new Date().toLocaleTimeString();
        Object.entries(nowMap).forEach(([id, d]) => {
          const temp = d.temp;
          const hum = d.hum;
          if ((temp !== null && temp > TEMP_THRESHOLD) || (hum !== null && hum > HUM_THRESHOLD)) {
            const type = temp !== null && temp > TEMP_THRESHOLD ? 'High Temp' : 'High Humidity';
            const val = temp !== null && temp > TEMP_THRESHOLD ? `${temp}°C` : `${hum}%`;
            setAlerts(prev => {
              const filtered = prev.filter(a => a.dev !== id);
              const nextAlert = { time: now, dev: id, type, val };
              const merged = [nextAlert, ...filtered].slice(0, 50);
              // persist historyLog too
              setHistoryLog(prevLog => {
                const newLog = [nextAlert, ...prevLog].slice(0, 200);
                try { localStorage.setItem('history_log', JSON.stringify(newLog)); } catch (e) {}
                return newLog;
              });
              try { localStorage.setItem('alerts', JSON.stringify(merged)); } catch (e) {}
              return merged;
            });
          }
        });
      } catch (err) {
        console.error('Polling error', err);
        setIsConnected(false);
      }
    };

    // initial load from persisted history/alerts/layout
    try { const persisted = JSON.parse(localStorage.getItem('alerts') || '[]'); if (persisted.length) setAlerts(persisted); } catch (e) {}
    try { const persistedLog = JSON.parse(localStorage.getItem('history_log') || '[]'); if (persistedLog.length) setHistoryLog(persistedLog); } catch (e) {}

    fetchLatest();
    const id = setInterval(() => { if (mounted) fetchLatest(); }, POLL_INTERVAL);
    return () => { mounted = false; clearInterval(id); };
  }, []);

  // --- INTERACTION HANDLERS ---
  const handleMapClick = (e) => {
    if (modalOpen || mode === 'view') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = 100 - ((e.clientY - rect.top) / rect.height) * 100; 

    if (mode === 'add') {
      setTempPos({ x, y });
      setModalConfig({ type: 'input', title: 'Add New Device' });
      setTargetId('');
      setModalOpen(true);
    }
    if (mode === 'move' && movingSensorId) {
      saveLayoutToDB({ ...sensorPos, [movingSensorId]: { x, y } });
      setMovingSensorId(null);
      setMode('edit');
    }
  };

  const handleSensorClick = (e, id) => {
    if (mode === 'edit') {
      e.stopPropagation();
      setTargetId(id);
      setModalConfig({ type: 'menu', title: `Manage ${id}` });
      setModalOpen(true);
    }
  };

  const handleModalSubmit = (inputValue) => {
    if (!inputValue.trim()) { alert("Invalid ID"); return; }
    if (modalConfig.title === 'Add New Device') {
       if (sensorPos[inputValue]) { alert("ID exists!"); return; }
       saveLayoutToDB({ ...sensorPos, [inputValue]: tempPos });
       setMode('view');
    } 
    else if (modalConfig.title.includes('Rename')) {
       if (inputValue !== targetId && sensorPos[inputValue]) { alert("ID exists!"); return; }
       const newPos = { ...sensorPos };
       newPos[inputValue] = newPos[targetId];
       delete newPos[targetId];
       saveLayoutToDB(newPos);
       deleteDeviceFromDB(targetId);
    }
    setModalOpen(false);
  };

  const handleOptionSelect = (action) => {
    if (action === 'move') { setMovingSensorId(targetId); setMode('move'); setModalOpen(false); }
    else if (action === 'rename') { setModalConfig({ type: 'input', title: `Rename ${targetId}` }); }
    else if (action === 'delete') {
      if (window.confirm(`Delete ${targetId}? This cannot be undone.`)) {
        const newPos = { ...sensorPos }; 
        delete newPos[targetId]; 
        setSensorPos(newPos);
        setModalOpen(false);
        deleteDeviceFromDB(targetId);
      }
    }
  };

  const sensorList = Object.values(sensors);
  const onlineCount = sensorList.filter(s => s.status === 'online').length;
  const avgTemp = sensorList.length ? (sensorList.reduce((acc, curr) => acc + curr.temp, 0) / sensorList.length).toFixed(1) : 0;
  const avgHum = sensorList.length ? (sensorList.reduce((acc, curr) => acc + curr.hum, 0) / sensorList.length).toFixed(1) : 0;

  return (
    <div className="immersive-layout">
      <UniversalModal isOpen={modalOpen} onClose={() => setModalOpen(false)} onSubmit={handleModalSubmit} onOptionSelect={handleOptionSelect} type={modalConfig.type} title={modalConfig.title} initialValue={modalConfig.type === 'input' && modalConfig.title.includes('Rename') ? targetId : ''} />

      <aside className="floating-sidebar" onMouseEnter={() => setSidebarWidth(200)} onMouseLeave={() => setSidebarWidth(84)}>
        {/* <div className="brand-icon"><Zap size={32} color="#3b82f6" fill="#3b82f6" /></div> */}
        <div className="brand-icon">
        <Zap 
        size={32} 
        color="#00ffcc"  /* เปลี่ยนเป็นเขียว Neon หรือ Cyan */
        fill="rgba(0, 255, 204, 0.2)" /* ใส่สีจางๆ ด้านในให้ดูมีมิติ */
        style={{ filter: 'drop-shadow(0 0 8px #00ffcc)' }} /* เพิ่มรัศมีเรืองแสง */
        />
        </div>
        <button className={`nav-item ${activeTab === 'map' ? 'active' : ''}`} onClick={() => setActiveTab('map')}><LayoutDashboard /> <span className="nav-text">Overview</span></button>
        <button className={`nav-item ${activeTab === 'charts' ? 'active' : ''}`} onClick={() => setActiveTab('charts')}><Activity /> <span className="nav-text">Analytics</span></button>
        <button className={`nav-item ${activeTab === 'history' ? 'active' : ''}`} onClick={() => setActiveTab('history')}><Clock /> <span className="nav-text">History Log</span></button>
        <div style={{ marginTop: 'auto', width: '100%', display: 'flex', justifyContent: 'center' }}>{isConnected ? <Wifi size={20} color="#00ffcc"/> : <WifiOff size={20} color="#ff3333"/>}</div>
      </aside>

      <header className="floating-header" style={{ left: `${sidebarWidth}px` }}>
        <div className="stat-card" style={{minWidth: '180px'}}>
            <div className="stat-icon" style={{color: '#94a3b8'}}><Filter size={18}/></div>
            <div className="stat-info">
                <p style={{marginBottom: '4px'}}>Department</p>
                <select 
                    value={selectedDept} 
                    onChange={(e) => setSelectedDept(e.target.value)}
                    style={{background:'transparent', color:'white', border:'none', outline:'none', cursor:'pointer', fontWeight:'bold', fontSize:'14px'}}
                >
                    <option value="all" style={{color:'black'}}>All Departments</option>
                    <option value="sp" style={{color:'black'}}>Spinning (SP)</option>
                    <option value="wv" style={{color:'black'}}>Weaving (WV)</option>
                    <option value="dy" style={{color:'black'}}>Drying (DY)</option>
                </select>
            </div>
        </div>
        <div className="stat-card"><div className="stat-icon" style={{color: '#3b82f6'}}><Layers size={20}/></div><div className="stat-info"><h3>{onlineCount}/{Object.keys(sensorPos).length}</h3><p>Online</p></div></div>
        <div className="stat-card"><div className="stat-icon" style={{color: '#f59e0b'}}><Thermometer size={20}/></div><div className="stat-info"><h3>{avgTemp}°C</h3><p>Avg Temp</p></div></div>
        <div className="stat-card"><div className="stat-icon" style={{color: '#06b6d4'}}><Droplets size={20}/></div><div className="stat-info"><h3>{avgHum}%</h3><p>Avg Hum</p></div></div>
        <div className="stat-card" style={{borderColor: alertCount > 0 ? '#ff3333' : ''}}><div className="stat-icon" style={{color: '#ff3333'}}><AlertOctagon size={20}/></div><div className="stat-info"><h3 style={{color: alertCount > 0 ? '#ff3333' : 'white'}}>{alertCount}</h3><p>Alerts</p></div></div>
      </header>

      <div className="map-layer" style={{ left: `${sidebarWidth}px` }}>
        <TransformWrapper initialScale={1} minScale={0.5} maxScale={8} centerOnInit={true} wheel={{ step: 0.1, disabled: activeTab !== 'map' || mode !== 'view' }} panning={{ disabled: activeTab !== 'map' || mode !== 'view' }}>
          {activeTab === 'map' && <FloatingControls mode={mode} setMode={setMode} />}
          <TransformComponent wrapperStyle={{ width: "100%", height: "100%" }}>
            <div className={`map-wrapper mode-${mode}`} onClick={handleMapClick}>
              <img src={IMAGE_URL} alt="Factory Map" className="map-img" style={{ opacity: activeTab === 'map' ? 1 : 0.3 }} />
              {Object.entries(sensorPos).map(([id, pos]) => {
                const dept = getDeptInfo(id);
                // Filtering Logic
                if (selectedDept !== 'all' && dept.prefix !== selectedDept) return null;

                const data = sensors[id] || {};
                const isAlert = data.temp > TEMP_THRESHOLD || data.hum > HUM_THRESHOLD;
                const isOnline = data.status === 'online';
                const color = isAlert ? '#ff3333' : (isOnline ? dept.color : '#555');
                const isMoving = movingSensorId === id;
                
                if (activeTab !== 'map') return null;
                return (
                  <div key={id} className={`sensor-marker ${isAlert ? 'alert' : ''}`} style={{ left: `${pos.x}%`, bottom: `${pos.y}%`, color: color, opacity: isMoving ? 0.5 : 1 }} onClick={(e) => handleSensorClick(e, id)}>
                    <div className="marker-ring"></div>
                    <div className="marker-core" style={{background: color}}></div>
                    {mode === 'view' && (
                      <div className="sensor-tooltip" style={{borderColor: isAlert ? '#ff3333' : 'rgba(255,255,255,0.2)'}}>
                        <div className="tooltip-header" style={{color: isAlert ? '#ff3333' : color}}>
                          {id}
                          <span className={`status-badge ${isOnline ? 'online' : 'offline'}`}>{isOnline ? 'ONLINE' : 'OFFLINE'}</span>
                        </div>
                        <div className="tooltip-body">
                          <div className="tooltip-row"><span>TEMP</span> <span className="val">{data.temp || '--'}°C</span></div>
                          <div className="tooltip-row"><span>HUM</span> <span className="val">{data.hum || '--'}%</span></div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </TransformComponent>
        </TransformWrapper>
      </div>

      {activeTab === 'charts' && (
        <div className="overlay-window">
          <h2 style={{marginTop:0, marginBottom: '20px', display:'flex', alignItems:'center', gap:'10px'}}><Activity color="#3b82f6"/> Real-time Analytics</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(450px, 1fr))', gap: '20px' }}>
            {Object.keys(history).length === 0 ? <p style={{color:'#666'}}>Waiting for data...</p> : 
             Object.entries(history)
              .filter(([id]) => selectedDept === 'all' || getDeptInfo(id).prefix === selectedDept)
              .map(([id, data]) => {
                const latest = data.length > 0 ? data[data.length - 1] : { temp: 0, hum: 0 };
                const dept = getDeptInfo(id);
                return (
                  <div key={id} style={{ background: 'rgba(0,0,0,0.3)', padding: '20px', borderRadius: '16px', border: '1px solid rgba(255,255,255,0.05)' }}>
                    <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'15px'}}>
                      <div style={{display:'flex', alignItems:'center', gap:'15px'}}>
                        <h4 style={{margin:0, fontSize:'18px', color: dept.color, background:'rgba(255,255,255,0.1)', padding:'4px 10px', borderRadius:'8px'}}>{id}</h4>
                        <div style={{display:'flex', alignItems:'center', gap:'5px'}}><Thermometer size={16} color="#ef4444"/><span style={{color:'#ef4444', fontWeight:'bold', fontSize:'16px'}}>{latest.temp}°C</span></div>
                        <div style={{display:'flex', alignItems:'center', gap:'5px', marginLeft:'10px'}}><Droplets size={16} color="#06b6d4"/><span style={{color:'#06b6d4', fontWeight:'bold', fontSize:'16px'}}>{latest.hum}%</span></div>
                      </div>
                      <span style={{fontSize:'12px', color:'#94a3b8', display:'flex', alignItems:'center', gap:'5px'}}><div style={{width:'8px', height:'8px', borderRadius:'50%', background:'#00ffcc', boxShadow:'0 0 5px #00ffcc'}}></div> Live</span>
                    </div>
                    <Plot data={[{ x: data.map(d => d.time), y: data.map(d => d.temp), type: 'scatter', mode: 'lines', fill: 'tozeroy', name: 'Temp', line: { color: '#ef4444', width: 3, shape: 'spline' } }, { x: data.map(d => d.time), y: data.map(d => d.hum), type: 'scatter', mode: 'lines', name: 'Hum', line: { color: '#06b6d4', width: 3, shape: 'spline' } }]} layout={{ autosize: true, height: 200, margin: { t: 10, b: 30, l: 30, r: 10 }, paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)', font: { color: '#94a3b8', size: 10 }, xaxis: { showgrid: false }, yaxis: { gridcolor: '#333' }, legend: { orientation: 'h', y: 1.1 }, hovermode: 'x unified' }} useResizeHandler={true} style={{ width: '100%' }} config={{ displayModeBar: false }} />
                  </div>
                );
            })}
          </div>
        </div>
      )}

      {activeTab === 'history' && (
        <div className="overlay-window">
          <h2 style={{marginTop:0, marginBottom: '20px', display:'flex', alignItems:'center', gap:'10px', color: '#fff'}}><Calendar /> History Alert Log (From DB)</h2>
          <div className="filter-bar">
            {['today', 'week', 'month', 'year'].map(f => (
              <button key={f} className={`filter-btn ${filter === f ? 'active' : ''}`} onClick={() => setFilter(f)}>{f.toUpperCase()}</button>
            ))}
          </div>
          <table className="glass-table">
            <thead>
              <tr><th>Date</th><th>Device</th><th>Dept</th><th>Issue</th><th>Max Value</th><th>Start - End</th><th>Status</th></tr>
            </thead>
            <tbody>
              {historyLog
                .filter(alert => selectedDept === 'all' || getDeptInfo(alert.device_id).prefix === selectedDept)
                .length === 0 ? (
                <tr><td colSpan="7" style={{textAlign:'center', color:'#666', padding:'40px'}}>No records found for this department</td></tr>
              ) : (
                historyLog
                  .filter(alert => selectedDept === 'all' || getDeptInfo(alert.device_id).prefix === selectedDept)
                  .map((alert, idx) => {
                    const dept = getDeptInfo(alert.device_id);
                    return (
                      <tr key={idx}>
                        <td>{alert.date_fmt}</td>
                        <td style={{fontWeight:'bold', color: '#fff'}}>{alert.device_id}</td>
                        <td style={{color: dept.color, fontSize:'12px'}}>{dept.name}</td>
                        <td>{alert.alert_type}</td>
                        <td style={{fontWeight:'bold', color: alert.alert_type.includes('Temp') ? '#ef4444' : '#06b6d4'}}>{alert.alert_value} {alert.alert_type.includes('Temp') ? '°C' : '%'}</td>
                        <td style={{fontFamily:'monospace', color:'#cbd5e1'}}>{alert.start_fmt} - {alert.end_fmt}</td>
                        <td><span className={`status-pill ${alert.status}`}>{alert.status.toUpperCase()}</span></td>
                      </tr>
                    );
                  })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default App;