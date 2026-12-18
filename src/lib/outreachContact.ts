// Named contact for an outreach lead (outreach plan, 18 Dec 2026: "a named person or no email"). Reads the text of a
// business's own website and returns the person we should write to, with their role, or null. Pure, so it is
// unit-tested; the website reading is in the outreach-contacts job. Precision over recall: Chris sees every name in
// the batch review and can change it, so a wrong name is worse than none.

export interface NamedContact { name: string; role: string | null; how: string }

// Roles, best first: whoever can say yes to advertising or ticketing.
const ROLES: Array<[RegExp, string]> = [
  [/\b(co-?founder|founder)s?\b/i, 'Founder'],
  [/\b(owner|proprietor|licensee|landlord|landlady)s?\b/i, 'Owner'],
  [/\b(managing director|director)\b/i, 'Director'],
  [/\b(general manager|venue manager|bar manager|restaurant manager|operations manager|manager)\b/i, 'Manager'],
  [/\b(marketing manager|marketing|events manager|events coordinator|partnerships)\b/i, 'Marketing / events'],
  [/\b(chef patron|chef-patron|head chef|executive chef)\b/i, 'Head chef'],
]

// Capitalised words that are never a first name on a business website.
const NOT_A_NAME = new Set(('the our your book table menu menus about contact home find visit opening hours privacy policy terms cookies ' +
  'gift vouchers private dining events event news blog shop order online delivery takeaway reserve reservations booking bookings ' +
  'head chef general manager owner owners founder director team meet welcome food drink drinks bar kitchen restaurant cafe pub hotel ' +
  'street road lane square london manchester birmingham leeds glasgow edinburgh bristol liverpool newcastle cardiff belfast ' +
  'monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october ' +
  'november december christmas new year happy sign follow instagram facebook twitter tiktok email phone call us we all rights ' +
  'reserved limited ltd company registered house view more read join live music quiz night sunday roast lunch dinner breakfast brunch ' +
  'cocktails wine beer coffee tea and or with at by for from in on of to a an this that best award winning family run est established').split(' '))

const WORD = "[A-Z][a-z]+(?:[-'][A-Z][a-z]+)?"
const isNameWord = (w: string) => w.length >= 2 && !NOT_A_NAME.has(w.toLowerCase())

/** "Sarah Jones" when both words look like a name. */
function cleanName(first: string, last?: string): string | null {
  if (!isNameWord(first)) return null
  if (last && !isNameWord(last)) return null
  return last ? `${first} ${last}` : first
}

function roleOf(s: string): string | null {
  for (const [re, label] of ROLES) if (re.test(s)) return label
  return null
}

/**
 * The named person behind this business, from its website text and the address we would write to.
 * 1. The address itself is a person's ("sarah@…", "sarah.jones@…") and the site names them: that person.
 * 2. A name next to a role on the site ("Sarah Jones, Owner", "Owner: Sarah Jones", "owned by Sarah Jones").
 */
export function findNamedContact(text: string, email: string | null): NamedContact | null {
  const t = text.replace(/\s+/g, ' ')
  // 1. Personal address.
  const local = (email ?? '').split('@')[0].toLowerCase()
  const parts = local.split(/[._-]/).filter(Boolean)
  if (parts.length && /^[a-z]{3,12}$/.test(parts[0]) && !NOT_A_NAME.has(parts[0]) && !/^(info|hello|enquir\w*|contact|bookings?|reservations?|events?|office|admin|sales|marketing|team|mail|general|hi|hey|manager|owner|press|media|partners?)$/.test(parts[0])) {
    const first = parts[0][0].toUpperCase() + parts[0].slice(1)
    const last = parts[1] && /^[a-z]{2,20}$/.test(parts[1]) ? parts[1][0].toUpperCase() + parts[1].slice(1) : null
    const full = last && new RegExp(`\\b${first} ${last}\\b`).test(t) ? `${first} ${last}` : null
    if (full) {
      const at = t.indexOf(full)
      return { name: full, role: roleOf(t.slice(Math.max(0, at - 60), at + 80)), how: `their address (${local}@) and the website` }
    }
    // "sarah@" alone: only when the site writes "Sarah <Surname>" right beside a role ("Sarah Jones, Owner").
    if (!last) for (const m of t.matchAll(new RegExp(`\\b${first} (${WORD})\\b`, 'g'))) {
      const role = roleOf(t.slice(Math.max(0, (m.index ?? 0) - 40), (m.index ?? 0) + m[0].length + 40))
      if (role && isNameWord(m[1])) return { name: `${first} ${m[1]}`, role, how: `their address (${local}@) and the website` }
    }
  }
  // 2. A name beside a role. The name must be capitalised on the page (the role words match in any case).
  const capital = (a: string, b: string) => /^[A-Z]/.test(a) && /^[A-Z]/.test(b)
  const found: Array<{ name: string; role: string; rank: number }> = []
  for (const [i, [re, label]] of ROLES.entries()) {
    const role = re.source.replace(/\((?!\?)/g, '(?:')
    const patterns = [
      new RegExp(`\\b(${WORD}) (${WORD})\\s*(?:,|-|–|—|\\||\\()\\s*(?:our |the )?(?:${role})`, 'gi'),
      new RegExp(`(?:${role})\\s*(?::|-|–|—|,)\\s*(${WORD}) (${WORD})\\b`, 'gi'),
    ]
    for (const p of patterns) for (const m of t.matchAll(p)) {
      const name = capital(m[1], m[2]) ? cleanName(m[1], m[2]) : null
      if (name) found.push({ name, role: label, rank: i })
    }
  }
  for (const m of t.matchAll(new RegExp(`\\b([Oo]wned|[Rr]un|[Ff]ounded|[Mm]anaged) by (${WORD}) (${WORD})\\b`, 'g'))) {
    const verb = m[1].toLowerCase(), name = cleanName(m[2], m[3])
    if (name) found.push({ name, role: verb === 'founded' ? 'Founder' : verb === 'managed' ? 'Manager' : 'Owner', rank: verb === 'managed' ? 3 : 0 })
  }
  // "Matt Lovell and Rob Hampton founded The Oystermen in 2016": the first person named.
  for (const m of t.matchAll(new RegExp(`\\b(${WORD}) (${WORD})(?: and ${WORD}(?: ${WORD})?)? (founded|co-founded|opened|launched|started|own|owns|run|runs) `, 'g'))) {
    const name = cleanName(m[1], m[2])
    if (name) found.push({ name, role: /found|launch|start|open/.test(m[3]) ? 'Founder' : 'Owner', rank: 0 })
  }
  if (!found.length) return null
  found.sort((a, b) => a.rank - b.rank)
  return { name: found[0].name, role: found[0].role, how: 'the website' }
}

/** A personal address on the business's own domain for this person ("sarah@", "sarah.jones@", "sjones@"), if listed. */
export function personalAddress(emails: string[], name: string, domain: string): string | null {
  const [first, last] = name.toLowerCase().split(' ')
  const ok = (e: string) => e.endsWith(`@${domain}`) || e.endsWith(`.${domain}`)
  const local = (e: string) => e.split('@')[0]
  return emails.find(e => ok(e) && (local(e) === first || (last && [`${first}.${last}`, `${first}${last}`, `${first[0]}${last}`, `${first}_${last}`].includes(local(e))))) ?? null
}

