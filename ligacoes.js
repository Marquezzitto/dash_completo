(function () {
  const SESSION_DATA_KEY = 'dashboardLigacoes:data:v1';
  const SESSION_FILTER_KEY = 'dashboardLigacoes:filters:v1';
  const fileInput = document.getElementById('callsFileInput');
  const dropZone = document.getElementById('callsDropZone');
  const dateFrom = document.getElementById('callsDateFrom');
  const dateTo = document.getElementById('callsDateTo');
  const personSelect = document.getElementById('callsPerson');
  const resetButton = document.getElementById('callsReset');
  const fileLabel = document.getElementById('callsFileLabel');
  const status = document.getElementById('callsStatus');
  const statusBadge = document.getElementById('callsStatusBadge');
  const statusBadgeText = document.getElementById('callsStatusBadgeText');
  const dashboard = document.getElementById('callsDashboard');
  const emptyState = document.getElementById('callsEmptyState');
  const chartColors = {
    received: '#2dd4bf',
    made: '#fb923c',
    average: '#a3e635'
  };
  let records = [];
  let dailyChart = null;
  let peopleChart = null;
  let averageChart = null;
  let timeMixChart = null;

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

  function isValidRecord(record) {
    return record &&
      typeof record.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(record.date) &&
      typeof record.person === 'string' &&
      record.person.trim() !== '' &&
      ['received', 'made', 'receivedMinutes', 'madeMinutes'].every(key =>
        typeof record[key] === 'number' && Number.isFinite(record[key]) && record[key] >= 0
      );
  }

  function saveSessionData(nextRecords, name) {
    try {
      sessionStorage.setItem(SESSION_DATA_KEY, JSON.stringify({
        version: 1,
        fileName: name,
        records: nextRecords
      }));
    } catch (error) {
      try {
        sessionStorage.removeItem(SESSION_DATA_KEY);
      } catch (removeError) {
        console.error('Não foi possível remover os dados antigos da sessão.', removeError);
      }
      throw new Error('A planilha foi carregada, mas não pôde ser mantida nesta aba. O armazenamento da sessão está indisponível ou sem espaço.');
    }
  }

  function saveSessionFilters() {
    try {
      sessionStorage.setItem(SESSION_FILTER_KEY, JSON.stringify({
        dateFrom: dateFrom.value,
        dateTo: dateTo.value,
        person: personSelect.value
      }));
      return true;
    } catch (error) {
      console.error('Não foi possível salvar os filtros desta sessão.', error);
      return false;
    }
  }

  function readSessionFilters(savedRecords) {
    try {
      const saved = sessionStorage.getItem(SESSION_FILTER_KEY);
      if (!saved) return null;
      const filters = JSON.parse(saved);
      const dates = savedRecords.map(record => record.date);
      const people = new Set(savedRecords.map(record => record.person));
      const minDate = dates.reduce((min, date) => date < min ? date : min);
      const maxDate = dates.reduce((max, date) => date > max ? date : max);
      const from = typeof filters.dateFrom === 'string' && filters.dateFrom >= minDate && filters.dateFrom <= maxDate
        ? filters.dateFrom
        : minDate;
      const to = typeof filters.dateTo === 'string' && filters.dateTo >= minDate && filters.dateTo <= maxDate
        ? filters.dateTo
        : maxDate;
      return {
        dateFrom: from <= to ? from : minDate,
        dateTo: from <= to ? to : maxDate,
        person: filters.person === 'ALL' || people.has(filters.person) ? filters.person : 'ALL'
      };
    } catch (error) {
      console.error('Não foi possível recuperar os filtros desta sessão.', error);
      return null;
    }
  }

  function restoreSession() {
    let saved;
    try {
      saved = sessionStorage.getItem(SESSION_DATA_KEY);
    } catch (error) {
      console.error('Não foi possível acessar o armazenamento desta aba.', error);
      setStatus('O armazenamento desta aba está indisponível. Carregue a planilha novamente.', true);
      return;
    }
    if (!saved) return;

    try {
      const data = JSON.parse(saved);
      if (
        data.version !== 1 ||
        typeof data.fileName !== 'string' ||
        !Array.isArray(data.records) ||
        data.records.length === 0 ||
        !data.records.every(isValidRecord)
      ) {
        throw new Error('Os dados salvos nesta aba estão incompletos.');
      }
      const filters = readSessionFilters(data.records);
      loadRecords(data.records, data.fileName, { persist: false, filters });
      setStatus('Planilha recuperada nesta aba. Os dados permanecem enquanto ela estiver aberta.', false);
    } catch (error) {
      console.error('Não foi possível recuperar a planilha desta aba.', error);
      setStatus('Não foi possível recuperar a planilha salva nesta aba. Carregue o arquivo novamente.', true);
    }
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

  function longDateLabel(isoDate) {
    const parts = isoDate.split('-').map(Number);
    return new Intl.DateTimeFormat('pt-BR', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    }).format(new Date(parts[0], parts[1] - 1, parts[2]));
  }

  function isoDateLabel(date) {
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')
    ].join('-');
  }

  function weekStart(isoDate) {
    const parts = isoDate.split('-').map(Number);
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return isoDateLabel(date);
  }

  function addDays(isoDate, days) {
    const parts = isoDate.split('-').map(Number);
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    date.setDate(date.getDate() + days);
    return isoDateLabel(date);
  }

  function prepareChartPeriods(daily) {
    if (daily.length <= 14) {
      return {
        weekly: false,
        items: daily.map(day => ({
          ...day,
          label: dateLabel(day.key),
          detail: longDateLabel(day.key)
        }))
      };
    }

    const weeks = new Map();
    daily.forEach(day => {
      const start = weekStart(day.key);
      if (!weeks.has(start)) {
        weeks.set(start, {
          key: start,
          end: addDays(start, 6),
          received: 0,
          made: 0,
          receivedMinutes: 0,
          madeMinutes: 0
        });
      }
      const week = weeks.get(start);
      week.received += day.received;
      week.made += day.made;
      week.receivedMinutes += day.receivedMinutes;
      week.madeMinutes += day.madeMinutes;
    });

    return {
      weekly: true,
      items: Array.from(weeks.values())
        .sort((a, b) => a.key.localeCompare(b.key))
        .map(week => ({
          ...week,
          label: `Sem. ${dateLabel(week.key)}`,
          detail: `Semana de ${longDateLabel(week.key)} a ${longDateLabel(week.end)}`
        }))
    };
  }

  function formatPercent(value) {
    return new Intl.NumberFormat('pt-BR', {
      style: 'percent',
      maximumFractionDigits: 1
    }).format(value);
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
          rows: 0,
          dates: new Set()
        });
      }
      const item = result.get(id);
      item.received += record.received;
      item.made += record.made;
      item.receivedMinutes += record.receivedMinutes;
      item.madeMinutes += record.madeMinutes;
      item.rows += 1;
      if (record.received + record.made > 0) item.dates.add(record.date);
    });
    return Array.from(result.values()).map(item => ({ ...item, activeDays: item.dates.size }));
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

  function renderTables(daily, people, list, totalCalls) {
    const dailyBody = document.getElementById('callsDailyTable');
    const peopleBody = document.getElementById('callsPeopleTable');
    dailyBody.replaceChildren();
    peopleBody.replaceChildren();

    if (!daily.length) {
      const row = dailyBody.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 7;
      cell.className = 'empty-row';
      cell.textContent = 'Nenhuma chamada encontrada para os filtros selecionados.';
    } else {
      const peopleByDate = new Map();
      list.forEach(record => {
        if (!peopleByDate.has(record.date)) peopleByDate.set(record.date, new Map());
        const byPerson = peopleByDate.get(record.date);
        const total = record.received + record.made;
        byPerson.set(record.person, (byPerson.get(record.person) || 0) + total);
      });

      daily.forEach(day => {
        const total = day.received + day.made;
        const minutes = day.receivedMinutes + day.madeMinutes;
        const dailyPeople = Array.from((peopleByDate.get(day.key) || new Map()).entries())
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'));
        const row = dailyBody.insertRow();
        const values = [
          longDateLabel(day.key),
          formatInteger(day.received),
          formatInteger(day.made),
          formatInteger(total),
          formatMinutes(minutes),
          formatAverageMinutes(total ? minutes / total : 0),
          dailyPeople.length && dailyPeople[0][1] > 0
            ? `${dailyPeople[0][0]} (${formatInteger(dailyPeople[0][1])})`
            : '—'
        ];
        values.forEach((value, index) => {
          const cell = row.insertCell();
          cell.textContent = value;
          if (index > 0 && index < 6) cell.className = 'calls-number';
        });
      });
    }

    if (!people.length) {
      const row = peopleBody.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 11;
      cell.className = 'empty-row';
      cell.textContent = 'Nenhuma pessoa encontrada para os filtros selecionados.';
      return;
    }

    people.forEach((person, index) => {
      const total = person.received + person.made;
      const minutes = person.receivedMinutes + person.madeMinutes;
      const row = peopleBody.insertRow();
      const values = [
        String(index + 1),
        person.key,
        formatInteger(person.received),
        formatMinutes(person.receivedMinutes),
        formatInteger(person.made),
        formatMinutes(person.madeMinutes),
        formatInteger(total),
        formatPercent(totalCalls ? total / totalCalls : 0),
        formatInteger(person.activeDays),
        formatMinutes(minutes),
        formatAverageMinutes(total ? minutes / total : 0)
      ];
      values.forEach((value, cellIndex) => {
        const cell = row.insertCell();
        cell.textContent = value;
        if (cellIndex === 0) cell.className = 'calls-rank';
        else if (cellIndex === 1) cell.className = 'calls-person';
        else cell.className = 'calls-number';
      });
    });
  }

  function baseChartOptions() {
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'nearest', intersect: true },
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: '#cbd5e1', usePointStyle: true, boxWidth: 9, padding: 18 }
        },
        tooltip: { mode: 'nearest', intersect: true }
      }
    };
  }

  function countScale(title) {
    return {
      beginAtZero: true,
      stacked: true,
      title: { display: true, text: title, color: '#94a3b8', font: { size: 11 } },
      ticks: {
        color: '#94a3b8',
        precision: 0,
        callback: value => formatInteger(value)
      },
      grid: { color: 'rgba(148,163,184,.12)' }
    };
  }

  function renderCharts(daily, people, chartPeriods) {
    [dailyChart, peopleChart, averageChart, timeMixChart].forEach(chart => {
      if (chart) chart.destroy();
    });
    const labels = chartPeriods.items.map(item => item.label);
    const peopleTop = people.slice(0, 5);

    dailyChart = new Chart(document.getElementById('callsDailyChart'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Recebidas', data: chartPeriods.items.map(item => item.received), backgroundColor: chartColors.received, borderRadius: 6, borderSkipped: false, categoryPercentage: .68, barPercentage: .82, stack: 'calls' },
          { label: 'Realizadas', data: chartPeriods.items.map(item => item.made), backgroundColor: chartColors.made, borderRadius: 6, borderSkipped: false, categoryPercentage: .68, barPercentage: .82, stack: 'calls' }
        ]
      },
      options: {
        ...baseChartOptions(),
        plugins: {
          ...baseChartOptions().plugins,
          tooltip: {
            callbacks: {
              title: items => items.length ? chartPeriods.items[items[0].dataIndex].detail : '',
              label: context => `${context.dataset.label}: ${formatInteger(context.parsed.y)} ligações`
            }
          }
        },
        scales: {
          x: {
            stacked: true,
            ticks: { color: '#cbd5e1', autoSkip: true, maxTicksLimit: chartPeriods.weekly ? 8 : 9, maxRotation: 0, padding: 8 },
            grid: { display: false }
          },
          y: countScale('Número de ligações')
        }
      }
    });

    peopleChart = new Chart(document.getElementById('callsPeopleChart'), {
      type: 'bar',
      data: {
        labels: peopleTop.map(item => item.key),
        datasets: [
          { label: 'Recebidas', data: peopleTop.map(item => item.received), backgroundColor: chartColors.received, borderRadius: 6, borderSkipped: false, categoryPercentage: .62, barPercentage: .78, stack: 'calls' },
          { label: 'Realizadas', data: peopleTop.map(item => item.made), backgroundColor: chartColors.made, borderRadius: 6, borderSkipped: false, categoryPercentage: .62, barPercentage: .78, stack: 'calls' }
        ]
      },
      options: {
        ...baseChartOptions(),
        indexAxis: 'y',
        scales: {
          x: countScale('Número de ligações'),
          y: {
            stacked: true,
            reverse: false,
            ticks: { color: '#cbd5e1' },
            grid: { display: false }
          }
        },
        onClick: (event, elements, chart) => {
          if (!elements.length) return;
          const selectedPerson = chart.data.labels[elements[0].index];
          if (!selectedPerson || personSelect.value === selectedPerson) return;
          personSelect.value = selectedPerson;
          render();
        },
        onHover: (event, elements) => {
          if (event.native) event.native.target.style.cursor = elements.length ? 'pointer' : 'default';
        }
      }
    });

    averageChart = new Chart(document.getElementById('callsAverageChart'), {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Minutos por ligação',
          data: chartPeriods.items.map(item => {
            const calls = item.received + item.made;
            return calls ? (item.receivedMinutes + item.madeMinutes) / calls : 0;
          }),
          borderColor: chartColors.average,
          backgroundColor: 'rgba(163,230,53,.12)',
          pointBackgroundColor: chartColors.average,
          pointRadius: chartPeriods.weekly ? 3 : 4,
          pointHoverRadius: 6,
          tension: .28,
          fill: true
        }]
      },
      options: {
        ...baseChartOptions(),
        plugins: {
          ...baseChartOptions().plugins,
          tooltip: {
            callbacks: {
              label: context => `Média: ${formatAverageMinutes(context.parsed.y)}`
            }
          }
        },
        scales: {
          x: { ticks: { color: '#cbd5e1', autoSkip: true, maxTicksLimit: chartPeriods.weekly ? 8 : 9, maxRotation: 0, padding: 8 }, grid: { display: false } },
          y: {
            beginAtZero: true,
            title: { display: true, text: 'Minutos por ligação', color: '#94a3b8', font: { size: 11 } },
            ticks: { color: '#94a3b8', callback: value => formatAverageMinutes(value) },
            grid: { color: 'rgba(148,163,184,.12)' }
          }
        }
      }
    });

    const receivedMinutes = daily.reduce((sum, item) => sum + item.receivedMinutes, 0);
    const madeMinutes = daily.reduce((sum, item) => sum + item.madeMinutes, 0);
    timeMixChart = new Chart(document.getElementById('callsTimeMixChart'), {
      type: 'doughnut',
      data: {
        labels: ['Tempo em ligações recebidas', 'Tempo em ligações realizadas'],
        datasets: [{
          data: [receivedMinutes, madeMinutes],
          backgroundColor: [chartColors.received, chartColors.made],
          borderColor: '#1e293b',
          borderWidth: 3,
          hoverOffset: 6
        }]
      },
      options: {
        ...baseChartOptions(),
        cutout: '62%',
        plugins: {
          ...baseChartOptions().plugins,
          tooltip: {
            callbacks: {
              label: context => {
                const total = receivedMinutes + madeMinutes;
                const value = Number(context.raw) || 0;
                const share = total ? ` (${formatPercent(value / total)})` : '';
                return `${context.label}: ${formatMinutes(value)}${share}`;
              }
            }
          }
        }
      }
    });
  }

  function render() {
    const filtered = filteredRecords();
    const totalReceived = filtered.reduce((sum, record) => sum + record.received, 0);
    const totalMade = filtered.reduce((sum, record) => sum + record.made, 0);
    const receivedMinutes = filtered.reduce((sum, record) => sum + record.receivedMinutes, 0);
    const madeMinutes = filtered.reduce((sum, record) => sum + record.madeMinutes, 0);
    const minutes = receivedMinutes + madeMinutes;
    const totalCalls = totalReceived + totalMade;
    const people = aggregate(filtered, 'person')
      .sort((a, b) => (b.received + b.made) - (a.received + a.made) || a.key.localeCompare(b.key, 'pt-BR'));
    const daily = aggregate(filtered, 'date').sort((a, b) => a.key.localeCompare(b.key));
    const activeDays = daily.filter(day => day.received + day.made > 0);
    const peakDay = activeDays.slice().sort((a, b) =>
      (b.received + b.made) - (a.received + a.made) || a.key.localeCompare(b.key)
    )[0];
    const peakPerson = people.find(person => person.received + person.made > 0);

    setMetric('callsTotal', formatInteger(totalCalls));
    setMetric('callsRecordsNote', `${formatInteger(filtered.length)} registros · ${formatInteger(people.length)} pessoas`);
    setMetric('callsReceived', formatInteger(totalReceived));
    setMetric('callsReceivedShare', `${formatPercent(totalCalls ? totalReceived / totalCalls : 0)} do volume`);
    setMetric('callsMade', formatInteger(totalMade));
    setMetric('callsMadeShare', `${formatPercent(totalCalls ? totalMade / totalCalls : 0)} do volume`);
    setMetric('callsAverage', formatAverageMinutes(totalCalls ? minutes / totalCalls : 0));
    setMetric('callsTimeTotal', formatMinutes(minutes));
    setMetric('callsTimeSplit', `Recebidas: ${formatMinutes(receivedMinutes)} · Realizadas: ${formatMinutes(madeMinutes)}`);
    setMetric('callsActiveDays', formatInteger(activeDays.length));
    setMetric(
      'callsDaysNote',
      activeDays.length
        ? `Média de ${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(totalCalls / activeDays.length)} ligações por dia`
        : 'Nenhuma chamada no filtro'
    );

    setMetric('callsPeakDay', peakDay ? longDateLabel(peakDay.key) : 'Sem dados');
    setMetric(
      'callsPeakDayNote',
      peakDay ? `${formatInteger(peakDay.received + peakDay.made)} ligações · ${formatInteger(peakDay.received)} recebidas e ${formatInteger(peakDay.made)} realizadas` : 'Ajuste os filtros ou carregue um relatório.'
    );
    setMetric('callsPeakPerson', peakPerson ? peakPerson.key : 'Sem dados');
    setMetric(
      'callsPeakPersonNote',
      peakPerson
        ? `${formatInteger(peakPerson.received + peakPerson.made)} ligações · ${formatPercent(totalCalls ? (peakPerson.received + peakPerson.made) / totalCalls : 0)} do volume`
        : 'Ajuste os filtros ou carregue um relatório.'
    );
    const leadingType = totalReceived === totalMade ? 'Volumes iguais' : (totalReceived > totalMade ? 'Recebidas' : 'Realizadas');
    const leadingCount = Math.max(totalReceived, totalMade);
    const leadingShare = totalCalls ? leadingCount / totalCalls : 0;
    setMetric('callsLeadingType', totalCalls ? leadingType : 'Sem dados');
    setMetric(
      'callsLeadingTypeNote',
      totalCalls ? `${formatInteger(leadingCount)} ligações · ${formatPercent(leadingShare)} do volume total` : 'Ajuste os filtros ou carregue um relatório.'
    );

    const chartPeriods = prepareChartPeriods(daily);
    setMetric(
      'callsDailyChartHeading',
      chartPeriods.weekly ? 'Ligações por semana' : 'Ligações por dia'
    );
    setMetric(
      'callsDailyChartHelp',
      chartPeriods.weekly
        ? 'Períodos acima de 14 dias são agrupados por semana para facilitar a comparação. O resumo diário abaixo mantém os valores exatos.'
        : 'Composição do volume do período: recebidas e realizadas por dia.'
    );
    setMetric(
      'callsAverageChartHeading',
      chartPeriods.weekly ? 'Duração média por semana' : 'Duração média por dia'
    );
    setMetric(
      'callsAverageChartHelp',
      chartPeriods.weekly
        ? 'Minutos totais da semana divididos pelo número de chamadas daquela semana.'
        : 'Minutos totais do dia divididos pelo número de chamadas daquele dia.'
    );

    if (personSelect.value === 'ALL') {
      setMetric('callsPeopleChartHeading', 'Top 5 pessoas por volume');
      setMetric('callsPeopleChartHelp', 'Recebidas e realizadas para as cinco pessoas com mais chamadas. Clique em uma barra para filtrar o painel por essa pessoa.');
    } else {
      setMetric('callsPeopleChartHeading', `Ligações de ${personSelect.value}`);
      setMetric('callsPeopleChartHelp', 'Visualização filtrada para a pessoa selecionada. Use “Limpar filtros” para voltar ao ranking.');
    }

    dashboard.hidden = false;
    emptyState.hidden = true;
    renderTables(daily, people, filtered, totalCalls);
    renderCharts(daily, people, chartPeriods);
    if (records.length) {
      setStatus(`${formatInteger(filtered.length)} registros no filtro · ${formatInteger(people.length)} pessoas · ${formatInteger(activeDays.length)} dias com chamadas.`, false);
    }
    const filtersSaved = saveSessionFilters();
    if (!filtersSaved) {
      setStatus('Os filtros não puderam ser salvos nesta aba. Seus dados continuam carregados até você sair.', true);
    }
    return filtersSaved;
  }

  function loadRecords(nextRecords, name, options) {
    const settings = options || {};
    let dataSaved = true;
    if (settings.persist !== false) {
      try {
        saveSessionData(nextRecords, name);
      } catch (error) {
        dataSaved = false;
        console.error(error);
      }
    }

    records = nextRecords;
    const dates = records.map(record => record.date).sort();
    dateFrom.min = dates[0];
    dateFrom.max = dates[dates.length - 1];
    dateTo.min = dates[0];
    dateTo.max = dates[dates.length - 1];
    dateFrom.value = settings.filters ? settings.filters.dateFrom : dates[0];
    dateTo.value = settings.filters ? settings.filters.dateTo : dates[dates.length - 1];
    dateFrom.disabled = false;
    dateTo.disabled = false;
    resetButton.disabled = false;

    const people = Array.from(new Set(records.map(record => record.person))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    personSelect.replaceChildren(new Option('Todas as pessoas', 'ALL'));
    people.forEach(person => personSelect.add(new Option(person, person)));
    personSelect.value = settings.filters ? settings.filters.person : 'ALL';
    personSelect.disabled = false;
    fileLabel.textContent = name;
    dropZone.classList.add('loaded');
    const filtersSaved = render();

    if (settings.persist === false) {
      setStatus(
        filtersSaved
          ? `Planilha recuperada nesta aba. ${formatInteger(records.length)} registros disponíveis enquanto ela permanecer aberta.`
          : 'Planilha recuperada, mas os filtros não puderam ser salvos nesta aba.',
        !filtersSaved
      );
    } else if (!dataSaved) {
      setStatus('Planilha carregada, mas não pôde ser salva nesta aba. O armazenamento está indisponível ou sem espaço.', true);
    } else if (filtersSaved) {
      setStatus(`Planilha salva nesta aba. ${formatInteger(records.length)} registros disponíveis até você fechá-la.`, false);
    } else {
      setStatus('Planilha salva nesta aba, mas os filtros não puderam ser mantidos.', true);
    }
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
  resetButton.addEventListener('click', () => {
    if (!records.length) return;
    const dates = records.map(record => record.date).sort();
    dateFrom.value = dates[0];
    dateTo.value = dates[dates.length - 1];
    personSelect.value = 'ALL';
    render();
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
  restoreSession();
})();
