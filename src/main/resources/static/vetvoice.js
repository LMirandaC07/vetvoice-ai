const $ = (selector) => document.querySelector(selector)
const view = $('#view')
const editor = $('#editor')
const form = $('#record-form')
const statusNames = { SCHEDULED: 'Agendada', CONFIRMED: 'Confirmada', CANCELLED: 'Cancelada', COMPLETED: 'Concluída' }
const directories = {
  pets: { title: 'Pets', button: 'Novo pet', fields: [['name', 'Nome'], ['species', 'Espécie'], ['breed', 'Raça', 'text', 80, false], ['clientId', 'Tutor', 'clients']] },
  clients: { title: 'Tutores', button: 'Novo tutor', fields: [['name', 'Nome'], ['email', 'E-mail', 'email'], ['phone', 'Telefone', 'tel', 30, false]] },
  veterinarians: { title: 'Equipe', button: 'Novo veterinário', fields: [['name', 'Nome'], ['email', 'E-mail', 'email'], ['specialty', 'Especialidade', 'text', 100]] },
}
const appointmentFields = [['petId', 'Pet', 'pets'], ['veterinarianId', 'Veterinário', 'veterinarians'], ['scheduledAt', 'Data e horário', 'datetime-local'], ['notes', 'Motivo da consulta', 'textarea', 500, false]]
const demo = new URLSearchParams(location.search).has('demo') || !['localhost', '127.0.0.1'].includes(location.hostname)
const dateKey = (date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
const parseDate = (date) => new Date(date + 'T12:00')
const move = (date, days) => {
  const copy = new Date(date)
  copy.setDate(copy.getDate() + days)
  return copy
}
const today = dateKey(new Date())
const startOfWeek = (date) => move(date, -((date.getDay() + 6) % 7))
const storeKey = 'vetvoice.demo.v1'

function initialData() {
  return {
    clients: [{id: 1, name: 'Marina Faria', email: 'marina@example.test', phone: '(11) 90000-0101'}, {id: 2, name: 'Rafael Duarte', email: 'rafael@example.test'}],
    pets: [{id: 3, name: 'Lola', species: 'Cão', breed: 'Sem raça definida', clientId: 1}, {id: 4, name: 'Nina', species: 'Gato', breed: '', clientId: 2}, {id: 5, name: 'Bento', species: 'Cão', breed: 'Beagle', clientId: 1}],
    veterinarians: [{id: 6, name: 'Dra. Renata Nunes', email: 'renata@example.test', specialty: 'Clínica geral'}, {id: 7, name: 'Dr. Caio Mendes', email: 'caio@example.test', specialty: 'Medicina felina'}],
    appointments: [
      {id: 8, petId: 3, veterinarianId: 6, scheduledAt: today + 'T09:00', status: 'CONFIRMED', notes: 'Vacinação'},
      {id: 9, petId: 4, veterinarianId: 7, scheduledAt: today + 'T10:30', status: 'SCHEDULED', notes: 'Consulta de rotina'},
      {id: 10, petId: 5, veterinarianId: 6, scheduledAt: today + 'T14:00', status: 'SCHEDULED', notes: 'Retorno'},
    ],
  }
}
let data = initialData()
let selected = today
let vet = ''
let ready = demo
const find = (kind, id) => data[kind].find(item => Number(item.id) === Number(id))
const page = () => Object.hasOwn(directories, location.hash.slice(1)) ? location.hash.slice(1) : 'agenda'
const dateFormat = (date, options) => new Intl.DateTimeFormat('pt-BR', options).format(date)
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]))

function feedback(message, error = false, selector = '#feedback') {
  const element = $(selector)
  element.textContent = message
  element.hidden = !message
  element.classList.toggle('error', error)
}

async function request(path, options = {}) {
  const response = await fetch('/api/' + path, { ...options, headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(90000) })
  const result = await response.json()
  if (!response.ok) throw new Error(result.message || Object.values(result.errors || {})[0] || 'Não foi possível concluir a operação.')
  return result
}

async function load() {
  if (demo) {
    try {
      const saved = JSON.parse(localStorage.getItem(storeKey))
      if (saved && Object.keys(data).every(key => Array.isArray(saved[key]))) data = saved
    } catch {
      feedback('O navegador não conseguiu carregar os dados da demonstração.', true)
    }
  } else {
    const keys = Object.keys(data)
    const values = await Promise.all(keys.map(key => request(key)))
    data = Object.fromEntries(keys.map((key, index) => [key, values[index]]))
  }
  ready = true
  render()
}

function persist() {
  try {
    localStorage.setItem(storeKey, JSON.stringify(data))
    return true
  } catch {
    return false
  }
}

function appointmentLine(item) {
  const petRecord = find('pets', item.petId)
  const name = item.petName || petRecord?.name
  const doctor = item.veterinarianName || find('veterinarians', item.veterinarianId)?.name
  const note = item.notes || 'Consulta'
  return `<li class="entry">
    <time datetime="${esc(item.scheduledAt)}">${esc(item.scheduledAt.slice(11, 16))}</time>
    <div><strong>${esc(name)}</strong><p>${esc(note)} · ${esc(doctor)}</p></div>
    <div class="entry-actions">
      <span class="status ${esc(item.status.toLowerCase())}">${esc(statusNames[item.status] || item.status)}</span>
      ${item.status === 'SCHEDULED' ? `<button type="button" data-action="confirm" data-id="${esc(item.id)}" aria-label="Confirmar consulta de ${esc(name)}">Confirmar</button>` : ''}
      ${['SCHEDULED', 'CONFIRMED'].includes(item.status) ? `<button type="button" data-action="cancel" data-id="${esc(item.id)}" aria-label="Cancelar consulta de ${esc(name)}">Cancelar</button>` : ''}
    </div>
  </li>`
}

function agenda() {
  const from = startOfWeek(parseDate(selected))
  const to = move(from, 6)
  const eligible = data.appointments.filter(item => !vet || String(item.veterinarianId) === vet)
  const dayRecords = eligible.filter(item => item.scheduledAt.startsWith(selected)).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
  const week = Array.from({length: 7}, (_, index) => {
    const day = move(from, index)
    const key = dateKey(day)
    const count = eligible.filter(item => item.scheduledAt.startsWith(key) && item.status !== 'CANCELLED').length
    return `<button class="day" type="button" data-day="${key}" aria-pressed="${key === selected}" aria-label="${esc(dateFormat(day, {dateStyle:'full'}))}"><small>${dateFormat(day, {weekday:'short'}).replace('.', '')}</small><b>${day.getDate()}</b><span>${count ? count + ' agend.' : '—'}</span></button>`
  }).join('')
  const options = data.veterinarians.map(item => `<option value="${esc(item.id)}" ${vet === String(item.id) ? 'selected' : ''}>${esc(item.name)}</option>`).join('')
  return `<div class="board">
    <section class="panel" aria-label="Agenda da semana">
      <div class="section-heading"><h2>${dateFormat(from, {day:'numeric', month:'short'})} – ${dateFormat(to, {day:'numeric', month:'short'})}</h2>
        <div class="week-controls"><button class="week-btn" type="button" data-step="-7" aria-label="Semana anterior">‹</button><button class="week-btn" type="button" data-today>Hoje</button><button class="week-btn" type="button" data-step="7" aria-label="Próxima semana">›</button></div>
      </div>
      <div class="week">${week}</div>
      <div class="list-heading">${esc(dateFormat(parseDate(selected), {weekday:'long', day:'numeric', month:'long'}))}</div>
      ${dayRecords.length ? `<ul class="list">${dayRecords.map(appointmentLine).join('')}</ul>` : '<p class="empty">Nenhuma consulta neste dia.</p>'}
    </section>
    <aside class="panel overview"><h2>Resumo do dia</h2>
      <dl>${['SCHEDULED','CONFIRMED','CANCELLED'].map(status => `<div><dt>${esc(statusNames[status])}s</dt><dd>${dayRecords.filter(item => item.status === status).length}</dd></div>`).join('')}</dl>
      <label>Filtrar por veterinário<select id="vet-filter"><option value="">Toda a equipe</option>${options}</select></label>
    </aside>
  </div>`
}

function directory(kind) {
  const entries = [...data[kind]].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  const details = (item) => {
    if (kind === 'pets') return [item.species, item.breed, find('clients', item.clientId)?.name]
    return [item.specialty, item.email, item.phone]
  }
  return `<section class="panel directory" aria-label="${directories[kind].title}">
    ${entries.length ? `<ul class="list">${entries.map(item => `<li><strong>${esc(item.name)}</strong><small>${details(item).filter(Boolean).map(esc).join(' · ')}</small></li>`).join('')}</ul>` : '<p class="empty">Nenhum cadastro encontrado.</p>'}
  </section>`
}

function render(focusSelector) {
  const kind = page()
  const section = directories[kind]
  $('#title').textContent = section?.title || 'Agenda'
  $('#subtitle').textContent = section ? data[kind].length + (data[kind].length === 1 ? ' cadastro' : ' cadastros') : dateFormat(parseDate(selected), {month:'long', year:'numeric'})
  $('#new-item').textContent = '+ ' + (section?.button || 'Nova consulta')
  $('#new-item').disabled = !ready
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + kind) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  if (ready) view.innerHTML = section ? directory(kind) : agenda()
  if (focusSelector) view.querySelector(focusSelector)?.focus()
}

function field([name, label, type = 'text', max = 150, required = true]) {
  const options = data[type]
  if (options) return `<label>${label}<select name="${name}" required><option value="">Selecione</option>${options.map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('')}</select></label>`
  if (type === 'textarea') return `<label>${label}<textarea name="${name}" maxlength="${max}"></textarea></label>`
  const time = type === 'datetime-local' ? `value="${selected}T09:00"` : ''
  return `<label>${label}<input name="${name}" type="${type}" maxlength="${max}" ${time} ${required ? 'required' : ''}></label>`
}

let editing
function openEditor() {
  const kind = page()
  if (kind === 'agenda' && (!data.pets.length || !data.veterinarians.length)) {
    feedback('Cadastre um pet e um veterinário antes de agendar.', true)
    return
  }
  if (kind === 'pets' && !data.clients.length) {
    feedback('Cadastre um tutor antes de cadastrar o pet.', true)
    return
  }
  editing = kind === 'agenda' ? 'appointments' : kind
  $('#dialog-title').textContent = directories[kind]?.button || 'Nova consulta'
  $('#fields').innerHTML = (directories[kind]?.fields || appointmentFields).map(field).join('')
  feedback('', false, '#form-error')
  editor.showModal()
}

async function save(payload) {
  if (editing === 'appointments') {
    const timestamp = new Date(payload.scheduledAt)
    if (timestamp <= new Date()) throw new Error('Escolha uma data e um horário futuros.')
    if (demo && data.appointments.some(item => item.veterinarianId === payload.veterinarianId && item.scheduledAt.slice(0, 16) === payload.scheduledAt && item.status !== 'CANCELLED')) {
      throw new Error('Este veterinário já tem uma consulta nesse horário.')
    }
  }
  if (!demo) return request(editing, {method:'POST', body:JSON.stringify(payload)})
  return { ...payload, id: Date.now(), ...(editing === 'appointments' ? {status:'SCHEDULED'} : {}) }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  const payload = Object.fromEntries(new FormData(form))
  for (const [key, value] of Object.entries(payload)) payload[key] = key.endsWith('Id') ? Number(value) : value.trim()
  $('#submit').disabled = true
  $('#close-editor').disabled = true
  feedback('', false, '#form-error')
  try {
    const record = await save(payload)
    data[editing].push(record)
    if (editing === 'appointments') selected = record.scheduledAt.slice(0, 10)
    const saved = !demo || persist()
    editor.close()
    feedback(saved ? 'Registro salvo.' : 'Registro salvo nesta sessão. O navegador bloqueou o armazenamento.', !saved)
    render()
  } catch (error) {
    feedback(error.message, true, '#form-error')
  } finally {
    $('#submit').disabled = false
    $('#close-editor').disabled = false
  }
})

view.addEventListener('click', async (event) => {
  const button = event.target.closest('button')
  if (!button) return
  const {day, step, action, id} = button.dataset
  if (day || step || button.hasAttribute('data-today')) {
    selected = day || (step ? dateKey(move(parseDate(selected), Number(step))) : today)
    render(`[data-day="${selected}"]`)
  } else if (action && (action !== 'cancel' || confirm('Cancelar esta consulta?'))) {
    button.disabled = true
    const item = find('appointments', id)
    try {
      const updated = demo ? {...item, status:action === 'confirm' ? 'CONFIRMED' : 'CANCELLED'} : await request('appointments/' + id + '/' + action, {method:'PATCH'})
      Object.assign(item, updated)
      const saved = !demo || persist()
      feedback(saved ? 'Consulta atualizada.' : 'Consulta atualizada nesta sessão.', !saved)
      render('[aria-pressed=true]')
    } catch (error) {
      feedback(error.message, true)
      button.disabled = false
    }
  }
})
view.addEventListener('change', (event) => {
  if (event.target.id === 'vet-filter') {
    vet = event.target.value
    render('#vet-filter')
  }
})
$('#new-item').addEventListener('click', openEditor)
$('#close-editor').addEventListener('click', () => editor.close())
editor.addEventListener('cancel', (event) => { if ($('#submit').disabled) event.preventDefault() })
window.addEventListener('hashchange', () => { feedback(''); render() })
$('#footer').hidden = !demo
if (demo) $('#workspace').textContent = 'Demonstração'
render()
load().catch(() => {
  view.textContent = 'Não foi possível carregar os dados. Recarregue a página para tentar novamente.'
})

const assistant = $('#assistant')
const assistantForm = $('#assistant-form')
const assistantAnswer = $('#assistant-answer')
$('#open-assistant').addEventListener('click', () => assistant.showModal())
$('#close-assistant').addEventListener('click', () => assistant.close())

assistantForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const question = new FormData(assistantForm).get('question').trim()
  if (!question) return
  const send = assistantForm.querySelector('[type=submit]')
  send.disabled = true
  assistantAnswer.hidden = false
  assistantAnswer.textContent = 'Aguardando resposta…'
  try {
    const path = demo ? '/api/ai/assistant' : '/api/ai/ask'
    const response = await fetch(path, {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({question}),
      signal: AbortSignal.timeout(90000),
    })
    if (response.status === 429) {
      assistantAnswer.textContent = 'O assistente atingiu o limite de perguntas. Tente mais tarde.'
    } else if (!response.ok) {
      assistantAnswer.textContent = 'O assistente está indisponível agora. Tente novamente mais tarde.'
    } else {
      const result = await response.json()
      assistantAnswer.textContent = result.source === 'guide'
        ? 'Guia do VetVoice · ' + result.answer
        : result.answer
    }
  } catch {
    assistantAnswer.textContent = 'Não foi possível receber uma resposta. Tente novamente.'
  } finally {
    send.disabled = false
  }
})

