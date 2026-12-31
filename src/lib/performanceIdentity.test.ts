// The one rule for "is this the same performance?", on the real cases that went wrong (Stage 3 brief, 31 Dec 2026).
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { comparePerformance, isFixture, ownRef, pageId, productOf, spektrixInstanceId, ticketmasterStart, titleRelation, type Listing, type Provider } from './performanceIdentity.ts'
import { londonToUtcIso } from './feedImportRules.ts'

const at = (title: string, day: string, time: string | null, venue: string, city: string, ref?: [Provider, string]): Listing => ({ title, start: londonToUtcIso(day, time), venue: { name: venue, city }, ref: ref ? { provider: ref[0], id: ref[1] } : null })
const says = (a: Listing, b: Listing, several?: boolean) => {
  const v = comparePerformance(a, b, { several })
  assert.equal(comparePerformance(b, a, { several }).verdict, v.verdict, 'the answer does not depend on which comes first')
  return v.verdict
}

describe('a seller id is the identity', () => {
  test('Sister Act, Derby: the same performance under a new page address', () => {
    const id = '902016AKQVRLDCKCRTGTNGRVCLSGCHHGG'
    assert.equal(spektrixInstanceId(`https://derbytheatre.co.uk/event/sisters-360/#${id}`), id)
    const row = (url: string) => ownRef({ id: 'x', source: 'derby_theatre', source_url: url, ticketmaster_id: null })
    assert.deepEqual(row(`https://derbytheatre.co.uk/event/sisters-360/#${id}`), row(`https://derbytheatre.co.uk/event/sister-act/#${id}`))
  })
  test('the same id is the same offer even after its title, day and venue change', () => {
    assert.equal(says(at('Old name', '2027-03-01', '19:30', 'Hall', 'Derby', ['ticketmaster', 'A1']), at('New name', '2027-04-02', '14:30', 'Arena', 'Leeds', ['ticketmaster', 'A1'])), 'same')
  })
  test('tracking never changes a page id; the performance after # does', () => {
    assert.equal(pageId('https://www.seetickets.com/tour/x?utm_source=a&awc=1'), pageId('https://seetickets.com/tour/x/'))
    assert.notEqual(pageId('https://t.example/show#1'), pageId('https://t.example/show#2'))
  })
  test('HOME booking pages and tourism pages', () => {
    assert.deepEqual(ownRef({ id: 'x', source: 'home_manchester', source_url: 'https://tickets.homemcr.org/home/website/ChooseSeats.aspx?EventInstanceId=4401&resize=true', ticketmaster_id: null }), { provider: 'spektrix', id: 'home_manchester/4401' })
    assert.equal(ownRef({ id: 'x', source: 'bradford_council', source_url: 'https://visitbradford.com/x', ticketmaster_id: null })?.provider, 'council')
  })
})

describe('never on the title alone', () => {
  test('Queen and Adele by candlelight, St Machar\'s Cathedral: other shows, whatever the time', () => {
    const v = 'St Machar\'s Cathedral', q = 'Candlelight: A Tribute to Queen - St Machar\'s Cathedral', a = 'Candlelight: A Tribute to Adele - St Machar\'s Cathedral'
    assert.equal(titleRelation(q, a, v), 'conflict')
    assert.equal(says(at(q, '2027-01-09', '18:15', v, 'Aberdeen'), at(a, '2027-02-12', '18:15', v, 'Aberdeen')), 'different')
    assert.notEqual(says(at(q, '2027-01-09', '18:15', v, 'Aberdeen'), at(a, '2027-01-09', '18:15', v, 'Aberdeen')), 'same')
    assert.equal(titleRelation('Candlelight: A Tribute to Fleetwood Mac', 'Candlelight: A Tribute to Michael Jackson'), 'conflict')
  })
  test('one title, one day, two theatres in one city', () => {
    assert.equal(says(at('Cinderella', '2027-01-02', '14:30', 'London Palladium', 'London'), at('Cinderella', '2027-01-02', '14:30', 'Richmond Theatre', 'London')), 'different')
  })
  test('one title, two days', () => assert.equal(says(at('Cat Clyde', '2027-01-26', '20:00', 'New Century', 'Manchester'), at('Cat Clyde', '2027-11-14', '19:30', 'New Century', 'Manchester')), 'different'))
  test('one shared word is not enough to call two names equal', () => assert.equal(titleRelation('Glee Club (Liverpool)', 'Glee Night', 'Liverpool Arts Club'), 'contained'))
  test('names written differently are still one name', () => {
    for (const [a, b] of [['Rag\'n\'Bone Man', 'Rag’n’Bone Man'], ['Fulham FC vs Sunderland AFC', 'Fulham vs Sunderland'], ['RØRY', 'Rory'], ['Map Dance', 'Mapdance']]) assert.equal(titleRelation(a, b), 'equal', `${a} / ${b}`)
  })
})

describe('two performances of one show', () => {
  const v = ['London Palladium', 'London'] as const, t = 'Cinderella Pantomime London'
  test('a matinee and an evening from one seller, or when any source lists two', () => {
    assert.equal(says(at(t, '2027-01-08', '14:30', ...v, ['stubhub', '1']), at(t, '2027-01-08', '19:30', ...v, ['stubhub', '2'])), 'different')
    assert.equal(says(at('Rob Auton: Jupiter', '2027-03-21', '15:30', 'The Crescent', 'York', ['see_tickets', '1']), at('Rob Auton: Jupiter', '2027-03-21', '19:00', 'The Crescent', 'York', ['ticketmaster', '1']), true), 'different')
  })
  test('two sources far apart, nobody lists two: a question, not a second show and not the same one', () => {
    assert.equal(says(at('Nickelback', '2027-05-28', '19:30', 'Utilita Arena Birmingham', 'Birmingham', ['council', '1']), at('Nickelback', '2027-05-28', '17:30', 'Utilita Arena Birmingham', 'Birmingham', ['ticketmaster', '1']), false), 'uncertain')
  })
  test('no time given: only the same when that day has one performance', () => {
    const a = at('Punch', '2027-01-25', null, 'Nottingham Playhouse', 'Nottingham', ['council', '1']), b = at('Punch', '2027-01-25', '19:30', 'Nottingham Playhouse', 'Nottingham', ['spektrix', '1'])
    assert.equal(says(a, b), 'uncertain'); assert.equal(says(a, b, true), 'uncertain'); assert.equal(says(a, b, false), 'same')
  })
  test('doors and start are one performance; over 45 minutes apart is a question', () => {
    const show = (time: string, p: Provider) => at('DMA\'S', '2027-02-11', time, 'York Barbican', 'York', [p, '1'])
    assert.equal(says(show('19:00', 'gigsberg'), show('19:30', 'ticketmaster')), 'same')
    assert.equal(says(show('18:30', 'gigsberg'), show('19:30', 'ticketmaster')), 'uncertain')
  })
  test('an hour in the title counts', () => {
    const c = (h: string, time: string) => at(`Vivaldi Four Seasons by Candlelight (${h})`, '2027-02-06', time, 'St Mary Le Strand Church', 'London')
    assert.equal(says(c('6pm', '18:00'), c('8pm', '20:00'), false), 'different')
    assert.equal(says(at('Comedy Club - 7pm Show', '2027-02-06', '19:00', 'Metronome', 'Nottingham'), at('Comedy Club - 7 O\'Clock Show', '2027-02-06', '19:00', 'Metronome', 'Nottingham')), 'same')
  })
})

describe('Wales v England rugby', () => {
  const S = ['Principality Stadium', 'Cardiff'] as const
  test('the men\'s and the women\'s match are two events, even on one day', () => {
    assert.equal(says(at('Wales v England', '2027-03-06', '16:40', ...S), at('Wales Women v England Women', '2027-04-10', '14:45', ...S)), 'different')
    assert.equal(says(at('Guinness Men\'s Six Nations: Wales v England', '2027-04-10', '14:45', ...S), at('Women\'s Six Nations: Wales v England', '2027-04-10', '14:45', ...S)), 'different')
  })
  test('one match at 14:45 and 16:45: a match is played once, so the time is in question', () => {
    const v = comparePerformance(at('Women\'s Six Nations: Wales v England', '2027-04-10', '16:45', ...S, ['council', '1']), at('Wales Women v England Women', '2027-04-10', '14:45', ...S, ['ticketmaster', '1']), { several: true })
    assert.equal(v.verdict, 'uncertain'); assert.match(v.why, /played once/)
  })
})

describe('Twist Museum: products and times', () => {
  const name = 'Twist Museum - London\'s Home of Illusions'
  const p = (kind: string, id: string, time: string | null = '10:00') => at(`${name} ${kind}`, '2027-04-26', time, 'Twist Museum', 'London', ['ticketmaster', id])
  test('peak, standard, flexible and timed entry stay apart', () => {
    assert.deepEqual(['PEAK', 'STANDARD', 'Off-Peak', 'Flexible Entry', 'Flexi Ticket'].map(k => productOf(`${name} ${k}`)), ['entry:peak', 'entry:standard', 'entry:offpeak', 'entry:flexible', 'entry:flexible'])
    assert.equal(says(p('PEAK', '1'), p('STANDARD', '2')), 'different')
    assert.equal(says(p('Flexible', '1', null), p('STANDARD', '2')), 'different')
    assert.equal(says(p('STANDARD', '1', '10:00'), p('STANDARD', '2', '12:00')), 'different')
  })
  test('an ordinary title that merely contains such a word is a show', () => assert.equal(productOf('Peak District Brass Band'), 'show'))
  test('a wrong-zone dateTime does not move the day; no time is no time, never 19:00', () => {
    const day = (iso: string | null) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso!))
    assert.equal(day(ticketmasterStart({ localDate: '2027-04-27', dateTime: '2027-04-26T22:00:00Z', noSpecificTime: true }, londonToUtcIso)), '27/04/2027, 00:00')
    assert.equal(day(ticketmasterStart({ localDate: '2027-07-01', localTime: '19:30:00', dateTime: '2027-07-01T18:30:00Z' }, (d, t) => londonToUtcIso(d, t?.slice(0, 5) ?? null))), '01/07/2027, 19:30')
    assert.equal(ticketmasterStart({ dateTime: '2027-07-01T18:30:00Z' }, londonToUtcIso), '2027-07-01T18:30:00Z')
  })
})
test('a hospitality package is not the show', () => assert.equal(says(at('Oasis - VIP Hospitality Package', '2027-05-28', '17:00', 'Celtic Park', 'Glasgow'), at('Oasis', '2027-05-28', '17:00', 'Celtic Park', 'Glasgow')), 'different'))
test('what counts as a match', () => {
  for (const t of ['Wales v England', 'Fulham FC vs Sunderland AFC', 'Moses Itauma vs Arslanbek Makhmudov']) assert.ok(isFixture(t), t)
  for (const t of ['Murder Trial Tonight V - Death in the Family', 'The Music of Zimmer vs Williams', 'Vivaldi']) assert.ok(!isFixture(t), t)
})
