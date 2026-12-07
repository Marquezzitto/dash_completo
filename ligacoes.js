(function () {
  const fileInput = document.getElementById('callsFileInput');
  const dropZone = document.getElementById('callsDropZone');
  const dateFrom = document.getElementById('callsDateFrom');
  const dateTo = document.getElementById('callsDateTo');
  const personSelect = document.getElementById('callsPerson');
  const fileLabel = document.getElementById('callsFileLabel');
  const status = document.getElementById('callsStatus');
  const statusBadge = document.getElementById('callsStatusBadge');
  const statusBadgeText = document.getElementById('callsStatusBadgeText');
  let records = [];
  let dailyChart = null;
  let directionChart = null;
  let peopleChart = null;

  if (typeof lucide !== 'undefined') lucide.createIcons();

  function normalizeHeader(value) {
    return String(value === null || value === undefined ? '' : value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  function findColumn(headers, candidates) {
    const accepted = candidates.map(normalizeHeader);
    return headers.findIndex(header => accepted.includes(normalizeHeader(header)));
  }

  function parseDate(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return [
        value.getFullYear(),
        String(value.getMonth() + 1).padStart(2, '0'),
        String(value.getDate()).padStart(2, '0')
      ].join('-');
    }

    if (typeof value === 'number' && window.XLSX && window.XLSX.SSF) {
      const parsed = window.XLSX.SSF.parse_date_code(value);
      if (parsed && parsed.y && parsed.m && parsed.d) {
        return [
          parsed.y,
          String(parsed.m).padStart(2, '0'),
          String(parsed.d).padStart(2, '0')
        ].join('-');
      }
    }

    const text = String(value === null || value === undefined ? '' : value).trim();
    let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
    match = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    return '';
  }

  function parseNumber(value, field, rowNumber) {
    if (value === null || value === undefined || String(value).trim() === '') return 0;
    let parsed = value;
    if (typeof value === 'string') {
      let text = value.trim().replace(/\s/g, '');
      if (text.includes(',') && text.includes('.')) text = text.replace(/\./g, '').replace(',', '.');
      else if (text.includes(',')) text = text.replace(',', '.');
      parsed = Number(text);
    }
    if (typeof parsed !== 'number' || !Number.isFinite(parsed) || parsed < 0) {
      throw new Error(`Valor inválido na linha ${rowNumber}, coluna "${field}".`);
    }
    return parsed;
  }

  function parseWorkbook(workbook) {
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) throw new Error('A planilha não contém nenhuma aba.');
    const sheet = workbook.Sheets[sheetName];
    const rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
    if (rows.length < 2) throw new Error('A primeira aba não contém linhas de dados.');

    const headers = rows[0].map(value => String(value === null || value === undefined ? '' : value).trim());
    const columns = {
      date: findColumn(headers, ['Data', 'Date']),
      person: findColumn(headers, ['Nome', 'Pessoa', 'Colaborador']),
      received: findColumn(headers, ['Recebidas', 'Chamadas recebidas']),
      made: findColumn(headers, ['Realizadas', 'Chamadas realizadas']),
      receivedMinutes: findColumn(headers, ['Min. recebidos', 'Min recebidos', 'Minutos recebidos']),
      madeMinutes: findColumn(headers, ['Min. realizados', 'Min realizados', 'Minutos realizados'])
    };
    const missing = Object.entries(columns)
      .filter(([, index]) => index < 0)
      .map(([key]) => ({
        date: 'Data',
        person: 'Nome',
        received: 'Recebidas',
        made: 'Realizadas',
        receivedMinutes: 'Min. recebidos',
        madeMinutes: 'Min. realizados'
      })[key]);
    if (missing.length) throw new Error(`Colunas não encontradas: ${missing.join(', ')}.`);

    const parsedRecords = [];
    rows.slice(1).forEach((row, index) => {
      const person = String(row[columns.person] === null || row[columns.person] === undefined ? '' : row[columns.person]).trim();
      if (!person) return;

      const rowNumber = index + 2;
      const date = parseDate(row[columns.date]);
      if (!date) throw new Error(`Data inválida na linha ${rowNumber}.`);
      const received = parseNumber(row[columns.received], 'Recebidas', rowNumber);
      const made = parseNumber(row[columns.made], 'Realizadas', rowNumber);
      const receivedMinutes = parseNumber(row[columns.receivedMinutes], 'Min. recebidos', rowNumber);
      const madeMinutes = parseNumber(row[columns.madeMinutes], 'Min. realizados', rowNumber);

      parsedRecords.push({
        date,
        person,
        received,
        made,
        receivedMinutes,
        madeMinutes
      });
    });

    if (!parsedRecords.length) throw new Error('Nenhuma linha com nome de pessoa foi encontrada.');
    return parsedRecords;
  }

  function formatInteger(value) {
    return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(value);
  }

  function formatMinutes(value) {
    const rounded = Math.round(value);
    const hours = Math.floor(rounded / 60);
    const minutes = rounded % 60;
    if (hours === 0) return `${minutes} min`;
    if (minutes === 0) return `${hours} h`;
    return `${hours} h ${minutes} min`;
  }

  function formatAverageMinutes(value) {
    if (!Number.isFinite(value) || value <= 0) return '0 min';
    if (value < 1) return `${Math.round(value * 60)} s`;
    return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(value)} min`;
  }

  function dateLabel(isoDate) {
    const parts = isoDate.split('-').map(Number);
    return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' })
      .format(new Date(parts[0], parts[1] - 1, parts[2]));
  }

  function aggregate(list, key) {
    const result = new Map();
    list.forEach(record => {
      const id = record[key];
      if (!result.has(id)) {
        result.set(id, {
          key: id,
          received: 0,
          made: 0,
          receivedMinutes: 0,
          madeMinutes: 0,
          rows: 0
        });
      }
      const item = result.get(id);
      item.received += record.received;
      item.made += record.made;
      item.receivedMinutes += record.receivedMinutes;
      item.madeMinutes += record.madeMinutes;
      item.rows += 1;
    });
    return Array.from(result.values());
  }

  function filteredRecords() {
    const start = dateFrom.value;
    const end = dateTo.value;
    const selectedPerson = personSelect.value;
    return records.filter(record =>
      (!start || record.date >= start) &&
      (!end || record.date <= end) &&
      (selectedPerson === 'ALL' || record.person === selectedPerson)
    );
  }

  function setStatus(message, isError) {
    status.textContent = message;
    status.classList.toggle('error', Boolean(isError));
    statusBadge.classList.toggle('active', !isError && records.length > 0);
    statusBadgeText.textContent = isError ? 'Erro ao carregar' : (records.length ? 'Planilha carregada' : 'Aguardando planilha');
  }

  function setMetric(id, value) {
    document.getElementById(id).textContent = value;
  }

  function renderTable(people) {
    const body = document.getElementById('callsPeopleTable');
    body.replaceChildren();
    if (!people.length) {
      const row = body.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 6;
      cell.className = 'calls-empty';
      cell.textContent = 'Nenhum registro encontrado para os filtros selecionados.';
      return;
    }

    people.forEach(person => {
      const total = person.received + person.made;
      const minutes = person.receivedMinutes + person.madeMinutes;
      const row = body.insertRow();
      [
        person.key,
        formatInteger(total),
        formatInteger(person.received),
        formatInteger(person.made),
        formatMinutes(minutes),
        formatAverageMinutes(total ? minutes / total : 0)
      ].forEach((value, index) => {
        const cell = row.insertCell();
        cell.textContent = value;
        if (index > 0) cell.className = 'calls-number';
      });
    });
  }

  function chartOptions() {
    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#cbd5e1', usePointStyle: true, boxWidth: 8 } },
        tooltip: { mode: 'index', intersect: false }
      },
      scales: {
        x: {
          ticks: { color: '#94a3b8' },
          grid: { color: 'rgba(148,163,184,.12)' }
        },
        y: {
          beginAtZero: true,
          ticks: { color: '#94a3b8', precision: 0 },
          grid: { color: 'rgba(148,163,184,.12)' }
        }
      }
    };
  }

  function renderCharts(daily, people) {
    [dailyChart, directionChart, peopleChart].forEach(chart => {
      if (chart) chart.destroy();
    });
    const labels = daily.map(item => dateLabel(item.key));
    const dailyTotals = daily.map(item => item.received + item.made);
    const peopleTop = people.slice(0, 10).reverse();

    dailyChart = new Chart(document.getElementById('callsDailyChart'), {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Ligações',
          data: dailyTotals,
          borderColor: '#8b5cf6',
          backgroundColor: 'rgba(139,92,246,.18)',
          fill: true,
          tension: .3
        }]
      },
      options: chartOptions()
    });

    directionChart = new Chart(document.getElementById('callsDirectionChart'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Recebidas', data: daily.map(item => item.received), backgroundColor: '#38bdf8', borderRadius: 4 },
          { label: 'Realizadas', data: daily.map(item => item.made), backgroundColor: '#a78bfa', borderRadius: 4 }
        ]
      },
      options: chartOptions()
    });

    peopleChart = new Chart(document.getElementById('callsPeopleChart'), {
      type: 'bar',
      data: {
        labels: peopleTop.map(item => item.key),
        datasets: [{
          label: 'Ligações',
          data: peopleTop.map(item => item.received + item.made),
          backgroundColor: '#10b981',
          borderRadius: 4
        }]
      },
      options: {
        ...chartOptions(),
        indexAxis: 'y',
        plugins: { ...chartOptions().plugins, legend: { display: false } },
        scales: {
          x: { ...chartOptions().scales.x, beginAtZero: true },
          y: { ...chartOptions().scales.y, ticks: { color: '#cbd5e1' } }
        }
      }
    });
  }

  function render() {
    const filtered = filteredRecords();
    const totalReceived = filtered.reduce((sum, record) => sum + record.received, 0);
    const totalMade = filtered.reduce((sum, record) => sum + record.made, 0);
    const minutes = filtered.reduce((sum, record) => sum + record.receivedMinutes + record.madeMinutes, 0);
    const totalCalls = totalReceived + totalMade;
    const people = aggregate(filtered, 'person')
      .sort((a, b) => (b.received + b.made) - (a.received + a.made) || a.key.localeCompare(b.key, 'pt-BR'));
    const daily = aggregate(filtered, 'date').sort((a, b) => a.key.localeCompare(b.key));
    const uniqueDays = new Set(filtered.map(record => record.date)).size;

    setMetric('callsTotal', formatInteger(totalCalls));
    setMetric('callsRecordsNote', `${formatInteger(filtered.length)} registros · ${formatInteger(people.length)} pessoas · ${formatInteger(uniqueDays)} dias`);
    setMetric('callsReceived', formatInteger(totalReceived));
    setMetric('callsReceivedShare', `${totalCalls ? new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 }).format(totalReceived / totalCalls) : '0%'} do total`);
    setMetric('callsMade', formatInteger(totalMade));
    setMetric('callsMadeShare', `${totalCalls ? new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 }).format(totalMade / totalCalls) : '0%'} do total`);
    setMetric('callsAverage', formatAverageMinutes(totalCalls ? minutes / totalCalls : 0));
    setMetric('callsTimeTotal', `Tempo total: ${formatMinutes(minutes)}`);
    renderTable(people);
    renderCharts(daily, people);
    if (records.length) {
      setStatus(`${formatInteger(filtered.length)} registros no período selecionado.`, false);
    }
  }

  function loadRecords(nextRecords, name) {
    records = nextRecords;
    const dates = records.map(record => record.date).sort();
    dateFrom.min = dates[0];
    dateFrom.max = dates[dates.length - 1];
    dateTo.min = dates[0];
    dateTo.max = dates[dates.length - 1];
    dateFrom.value = dates[0];
    dateTo.value = dates[dates.length - 1];
    dateFrom.disabled = false;
    dateTo.disabled = false;

    const people = Array.from(new Set(records.map(record => record.person))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    personSelect.replaceChildren(new Option('Todas as pessoas', 'ALL'));
    people.forEach(person => personSelect.add(new Option(person, person)));
    personSelect.disabled = false;
    fileLabel.textContent = name;
    dropZone.classList.add('loaded');
    render();
  }

  async function handleFile(file) {
    if (!file) return;
    const extension = file.name.split('.').pop().toLowerCase();
    if (!['xlsx', 'xls'].includes(extension)) {
      setStatus('Formato inválido. Selecione um arquivo .xlsx ou .xls.', true);
      return;
    }
    if (typeof window.XLSX === 'undefined') {
      setStatus('Não foi possível carregar o leitor Excel. Verifique sua conexão e atualize a página.', true);
      return;
    }

    setStatus('Lendo planilha...', false);
    try {
      const workbook = window.XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const nextRecords = parseWorkbook(workbook);
      loadRecords(nextRecords, file.name);
    } catch (error) {
      console.error(error);
      setStatus(error.message || 'Não foi possível ler a planilha.', true);
    }
  }

  fileInput.addEventListener('change', event => {
    const file = event.target.files[0];
    fileInput.value = '';
    return handleFile(file);
  });
  [dateFrom, dateTo, personSelect].forEach(control => control.addEventListener('change', () => {
    if (dateFrom.value && dateTo.value && dateFrom.value > dateTo.value) {
      setStatus('A data inicial não pode ser posterior à data final.', true);
      return;
    }
    if (records.length) render();
  }));
  dropZone.addEventListener('dragover', event => {
    event.preventDefault();
    dropZone.classList.add('dragging');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragging'));
  dropZone.addEventListener('drop', event => {
    event.preventDefault();
    dropZone.classList.remove('dragging');
    handleFile(event.dataTransfer.files[0]);
  });
})();
