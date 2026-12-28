// The small button at the right edge: who you are, what Claude does, and what the clock says.
const WORDS = {
  en: {
    title: 'Preview',
    note: 'Everything is invented and stays in this page. Nothing is sent, posted or saved.',
    who: 'Look at it as',
    claude: 'Let Claude answer what was sent back',
    claudeNote: 'Played by this page. It changes each post and sends it back to review.',
    time: 'Let time pass',
    hour: '1 hour',
    day: '1 day',
    again: 'Start again',
    none: 'No post was sent back. Send one back first, with a note.',
    done: (n) => (n === 1 ? 'Claude changed one post. It is marked as changed.' : `Claude changed ${n} posts. They are marked as changed.`),
    later: (text) => `The dashboard now thinks it is ${text}.`,
    outside: 'That opens only in the full demo and on the real dashboard.',
    close: 'Close',
    owner: 'Owner of everything',
    roles: { manager: 'Manager', approver: 'Approver', creator: 'Creator', viewer: 'Viewer' },
    profit: 'sees profit',
    open: 'Preview: person, Claude and time',
    choose: 'Who do you want to be?',
    chooseNote: 'Each person sees only their own brands and may do different things.',
  },
  id: {
    title: 'Pratinjau',
    note: 'Semua isinya contoh dan tetap di halaman ini. Tidak ada yang dikirim, diposting, atau disimpan.',
    who: 'Lihat sebagai',
    claude: 'Minta Claude memperbaiki yang dikembalikan',
    claudeNote: 'Diperankan oleh halaman ini. Setiap posting diubah lalu dikirim lagi untuk ditinjau.',
    time: 'Majukan waktu',
    hour: '1 jam',
    day: '1 hari',
    again: 'Mulai dari awal',
    none: 'Belum ada posting yang dikembalikan. Kembalikan satu dulu dengan catatan.',
    done: (n) => `Claude mengubah ${n} posting. Semuanya bertanda berubah.`,
    later: (text) => `Dasbor sekarang mengira ini ${text}.`,
    outside: 'Itu hanya terbuka di demo lengkap dan di dasbor yang asli.',
    close: 'Tutup',
    owner: 'Pemilik semuanya',
    roles: { manager: 'Manajer', approver: 'Penyetuju', creator: 'Kreator', viewer: 'Pembaca' },
    profit: 'melihat profit',
    open: 'Pratinjau: orang, Claude, dan waktu',
    choose: 'Anda ingin menjadi siapa?',
    chooseNote: 'Setiap orang hanya melihat brand-nya sendiri dan boleh melakukan hal yang berbeda.',
  },
}
export const words = () => WORDS[document.documentElement.lang === 'id' ? 'id' : 'en']
const BRAND = { zero: 'ZERO', 'jenang-gemi': 'Jenang Gemi', zfit: 'ZFIT' }
export function about(person) {
  const w = words()
  if (person.owner) return w.owner
  const roles = Object.entries(person.roles)
  const [, [role, profit]] = roles[0]
  return `${w.roles[role]} · ${roles.map(([brand]) => BRAND[brand]).join(', ')}${profit ? ` · ${w.profit}` : ''}`
}

const make = (tag, className, text) => {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text) element.textContent = text
  return element
}
let hint = null
export function say(text) {
  hint?.remove()
  hint = make('div', 'ip-say', text)
  hint.setAttribute('role', 'status')
  document.body.append(hint)
  const mine = hint
  setTimeout(() => mine.remove(), 4500)
}

export function people(list, current, choose) {
  const box = make('div', 'ip-people')
  for (const person of list) {
    const button = make('button', person.id === current ? 'is-on' : '')
    button.type = 'button'
    button.append(make('b', '', person.name[0]), make('strong', '', person.name), make('small', '', about(person)))
    button.onclick = () => choose(person)
    box.append(button)
  }
  return box
}

/** `does` holds what the buttons do: be(person), claude(), later(ms), again(). */
export function addPanel(list, now, does) {
  const button = make('button', 'ip-open')
  button.type = 'button'
  button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5.5v13l10-6.5z"/></svg>'
  let panel = null
  const close = () => {
    panel?.remove()
    panel = null
    button.setAttribute('aria-expanded', 'false')
  }
  const open = () => {
    const w = words()
    panel = make('div', 'ip-panel')
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-label', w.title)
    panel.append(make('h2', '', w.title), make('p', '', w.note), make('h3', '', w.who))
    panel.append(people(list, now(), (person) => (close(), does.be(person))))
    const act = (label, work, note) => {
      const one = make('button', 'ip-act', label)
      one.type = 'button'
      if (note) one.append(make('small', '', note))
      one.onclick = async () => {
        one.disabled = true
        close()
        await work()
      }
      return one
    }
    panel.append(act(w.claude, does.claude, w.claudeNote), make('h3', '', w.time))
    const row = make('div', 'ip-row')
    row.append(act('+ ' + w.hour, () => does.later(3_600_000)), act('+ ' + w.day, () => does.later(86_400_000)))
    panel.append(row, act(w.again, does.again))
    document.body.append(panel)
    button.setAttribute('aria-expanded', 'true')
    panel.querySelector('button').focus()
  }
  button.onclick = () => (panel ? close() : open())
  addEventListener('pointerdown', (event) => panel && !panel.contains(event.target) && !button.contains(event.target) && close())
  addEventListener('keydown', (event) => panel && event.key === 'Escape' && (event.stopPropagation(), close(), button.focus()), true)
  const name = () => {
    button.setAttribute('aria-label', words().open)
    button.title = words().open
  }
  name()
  new MutationObserver(name).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  document.body.append(button)
}
