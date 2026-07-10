(function(){
  'use strict';

  var MAX_ROWS = 500;   // rows rendered in the table
  var MAX_POINTS = 25;  // points plotted in the chart
  var SQL = null, db = null, lastResult = null, chartInstance = null;
  var currentView = 'table';
  var chartDirty = false;
  var tables = [];      // [{name, cols, types, rowCount}] — one per loaded CSV

  var schemaBody     = document.getElementById('schema-body');
  var sqlInput       = document.getElementById('sql-input');
  var runBtn         = document.getElementById('run-btn');
  var clearBtn       = document.getElementById('clear-btn');
  var shareBtn       = document.getElementById('share-btn');
  var resetBtn       = document.getElementById('reset-btn');
  var statusLine     = document.getElementById('status-line');
  var engineStatus   = document.getElementById('engine-status');
  var resultsTable   = document.getElementById('results-table');
  var tableEmpty     = document.getElementById('table-empty-state');
  var resultCount    = document.getElementById('result-count');
  var exportCsvBtn   = document.getElementById('export-csv-btn');
  var exportChartBtn = document.getElementById('export-chart-btn');
  var datasetFileName= document.getElementById('dataset-file-name');
  var viewTableBtn   = document.getElementById('view-table-btn');
  var viewChartBtn   = document.getElementById('view-chart-btn');
  var tableView      = document.getElementById('table-view');
  var chartView      = document.getElementById('chart-view');

  // The editor grows to fit its content, up to the CSS max-height, then scrolls.
  // Height must be reset before reading scrollHeight or it can only ever grow.
  function autoGrow(){
    if(!sqlInput) return;
    sqlInput.style.height = 'auto';
    sqlInput.style.height = sqlInput.scrollHeight + 'px';
  }

  function setQuery(text){
    sqlInput.value = text;
    autoGrow();
  }

  // ---------- engine init ----------
  if(typeof initSqlJs !== 'function'){
    engineFailed('the query engine script did not load');
  } else {
    initSqlJs({
      locateFile: function(f){ return 'vendor/' + f; },
      // Some servers (notably python http.server on Windows) send .wasm as
      // application/octet-stream. instantiateStreaming rejects that. Supplying
      // the bytes ourselves sidesteps the MIME check completely.
      instantiateWasm: function(imports, receive){
        fetch('vendor/sql-wasm.wasm')
          .then(function(r){
            if(!r.ok) throw new Error('sql-wasm.wasm returned ' + r.status);
            return r.arrayBuffer();
          })
          .then(function(bytes){ return WebAssembly.instantiate(bytes, imports); })
          .then(function(result){ receive(result.instance, result.module); })
          .catch(function(err){ engineFailed(err.message); });
        return {};   // tells emscripten we are handling it
      }
    })
      .catch(function(err){
        // Only genuine engine-load failures reach here.
        engineFailed(err && err.message ? err.message : String(err));
        throw err;
      })
      .then(function(mod){
        if(!mod || typeof mod.Database !== 'function'){
          engineFailed('the engine loaded but exposed no Database');
          return;
        }
        SQL = mod;
        engineStatus.textContent = 'ready';
        showEmptyState();
        var shared = readQueryFromUrl();
        if(shared){
          setQuery(shared);   // stays disabled until a CSV is loaded
          setStatus('Query loaded from the link. Load the CSV it expects, then run it.', '');
        }
      })
      .catch(function(err){
        // A fault after the engine was ready. Surface it honestly.
        if(engineStatus.textContent !== 'unavailable'){
          engineStatus.textContent = 'error';
          setStatus('Startup error: ' + (err && err.message ? err.message : err), 'err');
        }
      });
  }

  function engineFailed(reason){
    var isFile = location.protocol === 'file:';
    engineStatus.textContent = 'unavailable';

    if(isFile){
      schemaBody.innerHTML = '<div class="empty-state" style="padding:24px 12px;">' +
        '<div class="big">Needs a web server</div>' +
        'Opening this file directly does not work.</div>';
      setStatus('Bench must be served over http://, not opened as a file. ' +
        'Run start-bench.bat (Windows) or start-bench.sh (Mac/Linux) in this folder, ' +
        'then open http://localhost:8000', 'err');
    } else {
      schemaBody.innerHTML = '<div class="empty-state" style="padding:28px 14px;">' +
        '<div class="big">Could not start</div>Refresh the page to try again.</div>';
      setStatus('The query engine could not load: ' + reason, 'err');
    }
    sqlInput.disabled = true;
    sqlInput.placeholder = 'The query engine is unavailable.';
    runBtn.disabled = true;
    clearBtn.disabled = true;
    resetBtn.disabled = true;
    shareBtn.disabled = true;
  }

  // ---------- loading data ----------
  function showEmptyState(){
    schemaBody.innerHTML = '<div class="empty-state" style="padding:28px 14px;">' +
      '<div class="big">No data yet</div>Load a CSV to get started.</div>';
    setQuery('');
    sqlInput.placeholder = 'Load a CSV to write your first query\u2026';
    sqlInput.disabled = true;
    runBtn.disabled = true;
    clearBtn.disabled = true;
    resetBtn.disabled = true;
    shareBtn.disabled = true;
    clearResults();
    setStatus('Load a CSV to get started.', '');
  }

  // SQLite keywords we would otherwise have to quote in every query.
  var RESERVED = {'table':1,'select':1,'from':1,'where':1,'group':1,'order':1,'index':1,
    'join':1,'on':1,'as':1,'by':1,'limit':1,'null':1,'not':1,'and':1,'or':1,'in':1,'values':1};

  // orders.csv -> orders ;  "My Orders (2025).csv" -> My_Orders_2025 ;  duplicates get _2
  function tableNameFor(filename){
    var base = String(filename).replace(/\.[^.]*$/, '');
    if(base.normalize) base = base.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    base = base.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    if(!base) base = 'table';
    if(/^\d/.test(base)) base = 't_' + base;
    if(RESERVED[base.toLowerCase()]) base = base + '_tbl';
    var name = base, n = 1;
    while(tableExists(name)){ n++; name = base + '_' + n; }
    return name;
  }

  function tableExists(name){
    var l = name.toLowerCase();
    return tables.some(function(t){ return t.name.toLowerCase() === l; });
  }

  // Files load one after another; a failure in one leaves the others intact.
  function loadCsvFiles(fileList){
    if(!SQL){
      setStatus(location.protocol === 'file:'
        ? 'Bench must be served over http://. Run start-bench.bat, then open http://localhost:8000'
        : 'The query engine is not ready yet.', 'err');
      return;
    }
    var files = Array.prototype.slice.call(fileList);
    var loaded = [], failed = [];

    (function next(){
      if(!files.length) return finish();
      var file = files.shift();
      setStatus('Reading ' + file.name + '\u2026', '');
      Papa.parse(file, {
        header: false, dynamicTyping: false, skipEmptyLines: 'greedy',
        complete: function(res){
          try{
            var grid = res.data;
            if(grid.length < 2) throw new Error('needs a header row and at least one data row');
            var name = tableNameFor(file.name);
            addTable(name, nameColumns(grid[0]), grid.slice(1));
            loaded.push(name);
          }catch(err){
            failed.push(file.name + ' (' + err.message + ')');
          }
          next();
        },
        error: function(err){ failed.push(file.name + ' (' + err.message + ')'); next(); }
      });
    })();

    function finish(){
      renderSchema();
      if(!tables.length){ showEmptyState(); }
      else {
        datasetFileName.textContent = tables.length + ' table' + (tables.length === 1 ? '' : 's');
        sqlInput.disabled = false;
        runBtn.disabled = false;
        clearBtn.disabled = false;
        resetBtn.disabled = false;
        shareBtn.disabled = false;
        if(loaded.length && !sqlInput.value.trim()){
          setQuery('select * from ' + loaded[0] + ' limit 20;');
        }
      }
      var msg = loaded.length ? 'Loaded ' + loaded.join(', ') + '.' : '';
      if(failed.length) msg += (msg ? ' ' : '') + 'Skipped ' + failed.join('; ') + '.';
      setStatus(msg || 'Nothing was loaded.', failed.length ? 'err' : 'ok');
      if(loaded.length && sqlInput.value.trim()) runQuery();
    }
  }

  // Blank headers get a position name; repeats get a numeric suffix.
  function nameColumns(header){
    var seen = {}, out = [];
    for(var i = 0; i < header.length; i++){
      var name = String(header[i] == null ? '' : header[i]).replace(/^\uFEFF/, '').trim();
      if(!name) name = 'column_' + (i + 1);
      if(seen[name]){ name = name + '_' + (++seen[name]); }
      else { seen[name] = 1; }
      out.push(name);
    }
    if(!out.length) throw new Error('no columns were found');
    return out;
  }

  function isEmpty(v){ return v === null || v === undefined || String(v).trim() === ''; }

  // Numeric only if the text round-trips exactly, so "007" and "1e999" stay text.
  function isNumeric(s){
    if(!/^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return false;
    if(!isFinite(Number(s))) return false;
    if(/^-?0\d/.test(s)) return false;
    return true;
  }

  function inferType(rows, i){
    var sawValue = false;
    for(var r = 0; r < rows.length; r++){
      var v = rows[r][i];
      if(isEmpty(v)) continue;
      sawValue = true;
      if(!isNumeric(String(v).trim())) return 'TEXT';
    }
    return sawValue ? 'REAL' : 'TEXT';
  }

  function q(name){ return '"' + String(name).replace(/"/g, '""') + '"'; }

  // Adds one table to the shared database. Throws without side effects on failure.
  function addTable(name, cols, rows){
    var types = cols.map(function(_, i){ return inferType(rows, i); });
    if(!db) db = new SQL.Database();

    db.run('CREATE TABLE ' + q(name) + ' (' +
      cols.map(function(c, i){ return q(c) + ' ' + types[i]; }).join(', ') + ');');
    db.run('BEGIN TRANSACTION;');
    var stmt = db.prepare('INSERT INTO ' + q(name) + ' VALUES (' +
      cols.map(function(){ return '?'; }).join(',') + ');');
    try{
      for(var r = 0; r < rows.length; r++){
        var row = rows[r], vals = [];
        for(var i = 0; i < cols.length; i++){
          var v = row[i];                       // short rows pad with null
          vals.push(isEmpty(v) ? null : (types[i] === 'REAL' ? Number(String(v).trim()) : String(v)));
        }
        stmt.run(vals);                          // cells past cols.length are ignored
      }
      stmt.free();
      db.run('COMMIT;');
    }catch(err){
      try{ stmt.free(); db.run('ROLLBACK;'); db.run('DROP TABLE IF EXISTS ' + q(name) + ';'); }catch(e){}
      throw err;
    }
    tables.push({ name: name, cols: cols, types: types, rowCount: rows.length });
  }

  // Removes one table. The freed name becomes available again.
  function dropTable(name){
    try{ db.run('DROP TABLE IF EXISTS ' + q(name) + ';'); }
    catch(err){ setStatus('Could not remove ' + name + ': ' + err.message, 'err'); return; }

    tables = tables.filter(function(t){ return t.name !== name; });

    if(!tables.length){
      if(db){ try{ db.close(); }catch(e){} }
      db = null;
      emptyStateKeepingQuery();
      setStatus('Removed ' + name + '. No tables loaded.', '');
      return;
    }

    renderSchema();
    datasetFileName.textContent = tables.length + ' table' + (tables.length === 1 ? '' : 's');
    clearResults();
    setStatus('Removed ' + name + '.', '');
  }

  // Reset drops every table but leaves the query alone — the work is the typing.
  function resetData(){
    if(!tables.length) return;
    if(db){ try{ db.close(); }catch(e){} }
    db = null;
    tables = [];
    emptyStateKeepingQuery();
    setStatus('All tables removed. Your query is still here.', '');
  }

  // Empty state that preserves sqlInput.value.
  function emptyStateKeepingQuery(){
    schemaBody.innerHTML = '<div class="empty-state" style="padding:28px 14px;">' +
      '<div class="big">No data yet</div>Load a CSV to get started.</div>';
    datasetFileName.textContent = '';
    sqlInput.disabled = true;
    runBtn.disabled = true;
    clearBtn.disabled = true;
    resetBtn.disabled = true;
    shareBtn.disabled = true;
    clearResults();
  }

  function renderSchema(){
    schemaBody.innerHTML = '';
    if(!tables.length) return;
    tables.forEach(function(t){
      var block = document.createElement('div');
      block.className = 'table-block';

      var head = document.createElement('div');
      head.className = 'table-name-row';

      // The name area inserts; the button removes. Separate hit targets.
      var hit = document.createElement('div');
      hit.className = 'name-hit';
      hit.title = 'Click to insert this table name';
      hit.innerHTML = '<span aria-hidden="true" style="color:var(--steel);">\u25A4</span>' +
        '<span class="table-name">' + escapeHtml(t.name) + '</span>' +
        '<span class="row-count">' + t.rowCount.toLocaleString() + ' rows</span>';
      hit.addEventListener('click', function(){ insertAtCursor(t.name); });
      head.appendChild(hit);

      var drop = document.createElement('button');
      drop.className = 'drop-btn';
      drop.type = 'button';
      drop.textContent = '\u00D7';
      drop.title = 'Remove ' + t.name;
      drop.setAttribute('aria-label', 'Remove table ' + t.name);
      drop.addEventListener('click', function(e){
        e.stopPropagation();          // must not also insert the name
        dropTable(t.name);
      });
      head.appendChild(drop);

      block.appendChild(head);

      var list = document.createElement('div');
      list.className = 'col-list';
      t.cols.forEach(function(c, i){
        var row = document.createElement('div');
        row.className = 'col-item';
        row.innerHTML = '<span>' + escapeHtml(c) + '</span><span class="col-type">' + t.types[i] + '</span>';
        list.appendChild(row);
      });
      block.appendChild(list);
      schemaBody.appendChild(block);
    });
  }

  function insertAtCursor(text){
    if(sqlInput.disabled) return;
    var a = sqlInput.selectionStart, b = sqlInput.selectionEnd;
    sqlInput.value = sqlInput.value.slice(0, a) + text + sqlInput.value.slice(b);
    sqlInput.selectionStart = sqlInput.selectionEnd = a + text.length;
    autoGrow();
    sqlInput.focus();
  }

  // ---------- shareable query (the query travels, the data does not) ----------
  function encodeQuery(sql){
    var bytes = new TextEncoder().encode(sql), bin = '';
    for(var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeQuery(frag){
    var b64 = frag.replace(/-/g, '+').replace(/_/g, '/');
    while(b64.length % 4) b64 += '=';
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for(var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function readQueryFromUrl(){
    var m = /(?:^|[#&])q=([A-Za-z0-9\-_]+)/.exec(location.hash || '');
    if(!m) return null;
    try{ return decodeQuery(m[1]); }catch(e){ return null; }
  }

  function copyShareLink(){
    var sql = sqlInput.value.trim();
    if(!sql){ setStatus('Write a query first.', 'err'); return; }
    var url = location.origin + location.pathname + '#q=' + encodeQuery(sql);
    function done(){ setStatus('Link copied. It carries the query only \u2014 not your data.', 'ok'); }
    function fail(){ setStatus('Could not copy. The link is in the address bar.', 'err'); }
    location.hash = 'q=' + encodeQuery(sql);
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(url).then(done, fail);
    } else { fail(); }
  }

  function setStatus(msg, kind){
    statusLine.textContent = msg;
    statusLine.className = 'status-line' + (kind ? ' ' + kind : '');
  }

  // ---------- running ----------
  function runQuery(){
    if(!db || !tables.length){ setStatus('Load a CSV first.', 'err'); return; }
    var query = sqlInput.value.trim();
    if(!query){ setStatus('Write a query first.', 'err'); return; }

    var res;
    try{
      res = db.exec(query);
    }catch(err){
      setStatus('SQL error: ' + err.message, 'err');
      return;
    }

    if(!res.length){
      clearResults();
      setStatus('Query ran successfully and returned no rows.', 'ok');
      return;
    }

    var out = res[res.length - 1];
    lastResult = { columns: out.columns, values: out.values };
    renderTable(lastResult);
    if(currentView === 'chart') renderChart(lastResult);
    else chartDirty = true;

    var n = out.values.length;
    resultCount.textContent = n.toLocaleString() + ' row' + (n === 1 ? '' : 's') +
      (n > MAX_ROWS ? ' (showing first ' + MAX_ROWS.toLocaleString() + ')' : '');
    exportCsvBtn.disabled = false;
    setStatus('', '');
  }

  function clearResults(){
    lastResult = null;
    chartDirty = false;
    resultsTable.innerHTML = '';
    tableEmpty.style.display = '';
    resultCount.textContent = '';
    exportCsvBtn.disabled = true;
    exportChartBtn.disabled = true;
    if(chartInstance){ chartInstance.destroy(); chartInstance = null; }
    document.getElementById('result-chart').style.display = 'none';
    document.getElementById('chart-empty-state').style.display = 'flex';
  }

  function renderTable(result){
    tableEmpty.style.display = 'none';
    var MAX = MAX_ROWS;
    var html = '<thead><tr>' + result.columns.map(function(c){ return '<th>' + escapeHtml(c) + '</th>'; }).join('') + '</tr></thead><tbody>';
    result.values.slice(0, MAX).forEach(function(row){
      html += '<tr>' + row.map(function(v){
        if(v === null) return '<td class="null">·</td>';
        return '<td class="' + (typeof v === 'number' ? 'num' : '') + '">' + escapeHtml(String(v)) + '</td>';
      }).join('') + '</tr>';
    });
    html += '</tbody>';
    resultsTable.innerHTML = html;
  }

  function escapeHtml(s){
    return String(s).replace(/[&<>"']/g, function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }

  // ---------- chart ----------
  function findNumericColumn(result){
    for(var col = 1; col < result.columns.length; col++){
      for(var row = 0; row < Math.min(result.values.length, 50); row++){
        var v = result.values[row][col];
        if(v === null) continue;
        if(typeof v === 'number') return col;
        break;
      }
    }
    return -1;
  }

  function renderChart(result){
    var canvas = document.getElementById('result-chart');
    var empty  = document.getElementById('chart-empty-state');
    if(chartInstance){ chartInstance.destroy(); chartInstance = null; }
    exportChartBtn.disabled = true;

    if(typeof Chart === 'undefined'){
      canvas.style.display = 'none';
      empty.style.display = 'flex';
      empty.querySelector('.big').textContent = 'Charting unavailable';
      return;
    }

    var numIdx = (result.columns.length >= 2 && result.values.length) ? findNumericColumn(result) : -1;
    if(numIdx === -1){
      canvas.style.display = 'none';
      empty.style.display = 'flex';
      return;
    }

    canvas.style.display = '';
    empty.style.display = 'none';

    var slice  = result.values.slice(0, MAX_POINTS);
    var labels = slice.map(function(r){ return r[0] === null ? '·' : String(r[0]); });
    var values = slice.map(function(r){ return typeof r[numIdx] === 'number' ? r[numIdx] : null; });

    chartInstance = new Chart(canvas, {
      type: labels.length <= 8 ? 'bar' : 'line',
      data: { labels: labels, datasets: [{
        label: result.columns[numIdx], data: values,
        backgroundColor:'#A6790A', borderColor:'#A6790A',
        borderWidth:2, borderRadius:3, tension:0.3, pointRadius:3, spanGaps:true
      }]},
      options: {
        responsive:true, maintainAspectRatio:false, animation:false,
        plugins:{ legend:{ display:false } },
        scales:{
          y:{ beginAtZero:true, grid:{ color:'#E3E0D6' }, ticks:{ color:'#8B93A0' } },
          x:{ grid:{ display:false }, ticks:{ color:'#8B93A0', maxRotation:45 } }
        }
      }
    });
    exportChartBtn.disabled = false;
  }

  // ---------- export ----------
  function download(blobOrUrl, filename){
    var url = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
    var a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    if(typeof blobOrUrl !== 'string') URL.revokeObjectURL(url);
  }

  function exportCsv(){
    if(!lastResult) return;
    var lines = [lastResult.columns.map(csvCell).join(',')];
    lastResult.values.forEach(function(row){ lines.push(row.map(csvCell).join(',')); });
    download(new Blob([lines.join('\n')], {type:'text/csv'}), 'query_result.csv');
  }

  function csvCell(v){
    if(v === null || v === undefined) return '';
    var s = String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s;
  }

  function exportChart(){
    if(!chartInstance) return;
    download(chartInstance.toBase64Image('image/png', 1), 'query_chart.png');
  }

  // ---------- views ----------
  function setView(view){
    currentView = view;
    viewTableBtn.classList.toggle('active', view === 'table');
    viewChartBtn.classList.toggle('active', view === 'chart');
    tableView.style.display = view === 'table' ? '' : 'none';
    chartView.style.display = view === 'chart' ? '' : 'none';
    exportCsvBtn.style.display   = view === 'table' ? '' : 'none';
    exportChartBtn.style.display = view === 'chart' ? '' : 'none';
    if(view === 'chart' && lastResult && (chartDirty || !chartInstance)){
      renderChart(lastResult);
      chartDirty = false;
    }
  }

  // ---------- events ----------
  runBtn.addEventListener('click', runQuery);
  clearBtn.addEventListener('click', function(){
    setQuery('');
    clearResults();
    setStatus('Editor and results cleared.', '');
    sqlInput.focus();
  });
  shareBtn.addEventListener('click', copyShareLink);
  resetBtn.addEventListener('click', resetData);
  exportCsvBtn.addEventListener('click', exportCsv);
  exportChartBtn.addEventListener('click', exportChart);
  viewTableBtn.addEventListener('click', function(){ setView('table'); });
  viewChartBtn.addEventListener('click', function(){ setView('chart'); });

  sqlInput.addEventListener('input', autoGrow);

  sqlInput.addEventListener('keydown', function(e){
    if((e.ctrlKey || e.metaKey) && e.key === 'Enter'){ e.preventDefault(); runQuery(); }
  });

  document.getElementById('csv-upload').addEventListener('change', function(e){
    if(e.target.files && e.target.files.length){
      if(typeof Papa === 'undefined'){ setStatus('The CSV reader did not load. Refresh the page.', 'err'); return; }
      loadCsvFiles(e.target.files);
    }
    e.target.value = '';   // so re-picking the same file fires change again
  });
})();
