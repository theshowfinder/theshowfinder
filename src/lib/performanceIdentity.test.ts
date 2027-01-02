// The one rule for "is this the same performance?", on the real cases that went wrong (Stage 3 brief, 31 Dec 2026).
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { comparePerformance, isFixture, londonStartMinutes, ownRef, placeOn, refKey, sameBuilding, sameSource, withSellerId, pageId, productOf, spektrixInstanceId, ticketmasterStart, titleRelation, type Listing, type Provider } from './performanceIdentity.ts'
import { londonToUtcIso } from './feedImportRules.ts'

const at = (title: string, day: string, time: string | null, venue: string, city: string, ref?: [Provider, string]): Listing => ({ title, start: londonToUtcIso(day, time), venue: { name: venue, city }, ref: ref ? { provider: ref[0], source: ref[0], id: ref[1] } : null })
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
    assert.deepEqual(ownRef({ id: 'x', source: 'home_manchester', source_url: 'https://tickets.homemcr.org/home/website/ChooseSeats.aspx?EventInstanceId=4401&resize=true', ticketmaster_id: null }), { provider: 'spektrix', source: 'home_manchester', id: '4401', basis: 'number' })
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
  test('two times are doors and start only when a source says so; the gap alone proves nothing', () => {
    const show = (time: string, p: Provider, o: Partial<Listing> = {}): Listing => ({ ...at('DMA\'S', '2027-02-11', time, 'York Barbican', 'York', [p, '1']), ...o })
    assert.equal(says(show('19:00', 'gigsberg'), show('19:30', 'ticketmaster')), 'uncertain')
    assert.equal(says(show('19:00', 'gigsberg'), show('19:30', 'ticketmaster', { doors: londonToUtcIso('2027-02-11', '19:00') })), 'same')
    assert.equal(says(show('19:00', 'gigsberg'), show('19:30', 'ticketmaster', { doors: londonToUtcIso('2027-02-11', '18:30') })), 'uncertain')
    assert.equal(says(show('19:00', 'see_tickets', { timeIs: 'doors' }), show('19:30', 'ticketmaster', { timeIs: 'start' })), 'same')
  })
  test('two confirmed starts 30 minutes apart are two performances', () => {
    const show = (time: string, p: Provider): Listing => ({ ...at('Peppa Pig Live', '2027-02-11', time, 'Derby Theatre', 'Derby', [p, '1']), timeIs: 'start' })
    assert.equal(says(show('10:00', 'spektrix'), show('10:30', 'ticketmaster')), 'different')
  })
  test('timed entry at 10:00 and 10:15 under one title: two slots from one seller, a question from two', () => {
    const slot = (time: string, p: Provider, id: string) => at('Twist Museum', '2027-04-26', time, 'Twist Museum', 'London', [p, id])
    assert.equal(says(slot('10:00', 'ticketmaster', '1'), slot('10:15', 'ticketmaster', '2')), 'different')
    assert.equal(says(slot('10:00', 'ticketmaster', '1'), slot('10:15', 'see_tickets', '2')), 'uncertain')
  })
  test('a row goes on its one possible page; two possible pages are a question, never the first', () => {
    const slot = (time: string | null, id: string) => at('Twist Museum', '2027-04-26', time, 'Twist Museum', 'London', ['ticketmaster', id])
    const row = at('Twist Museum', '2027-04-26', '10:15', 'Twist Museum', 'London', ['see_tickets', 'x']), ten = slot('10:00', '1'), quarter = slot('10:15', '2')
    assert.equal(placeOn(row, [ten, quarter], { several: true }).page, quarter)
    for (const pages of [[quarter, slot('10:15', '3')], [quarter, slot(null, '4')]]) for (const order of [pages, [...pages].reverse()]) {
      const p = placeOn(row, order, { several: true }); assert.equal(p.page, null); assert.equal(p.verdict, 'uncertain'); assert.equal(p.ids.length, 2)
    }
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
  test('a play with a V in its name keeps both its performances; the same titles filed under sport are one match', () => {
    const ref = (id: string): [Provider, string] => ['see_tickets', id]
    for (const t of ['Derek V Derek', 'Dr Jekyll vs Mr Hyde']) {
      const a = at(t, '2027-02-06', '15:00', 'Matthews Hall', 'Topsham', ref('1')), b = at(t, '2027-02-06', '19:00', 'Matthews Hall', 'Topsham', ref('2'))
      assert.equal(comparePerformance(a, b).verdict, 'different', t)
      const two = { ...a, start: at(t, '2027-02-06', '19:30', 'Matthews Hall', 'Topsham').start, ref: ref('1') && a.ref }
      assert.equal(comparePerformance(two, b).verdict, 'different', `${t}: half an hour apart, one seller`)
      assert.match(comparePerformance({ ...a, sport: true }, b).why, /played once/)
    }
    for (const t of ['Sheffield Steelers v Belfast Giants', 'Notts County v Barnsley']) assert.match(comparePerformance(at(t, '2027-02-06', '12:30', 'The Ground', 'Leeds', ref('1')), at(t, '2027-02-06', '17:30', 'The Ground', 'Leeds', ref('2'))).why, /played once/, t)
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
  for (const t of ['Wales v England', 'Fulham FC vs Sunderland AFC', 'Sheffield Steelers v Belfast Giants', 'Notts County v Barnsley', 'Sky Bet League Two: Exeter City vs Gillingham', 'Rugby | Cardiff v Munster', 'Lancashire Lightning v Yorkshire, Roses T20', 'Six Nations - Italy V France']) assert.ok(isFixture(t), t)
  // Two names prove nothing by themselves: a boxing night is a match when its seller files it under sport.
  for (const t of ['Moses Itauma vs Arslanbek Makhmudov', 'Dubois V Parker']) { assert.ok(!isFixture(t), t); assert.ok(isFixture(t, true), t) }
  for (const t of ['Murder Trial Tonight V - Death in the Family', 'The Music of Zimmer vs Williams', 'Vivaldi', 'Derek V Derek: Matinee at Matthews Hall, Topsham', 'Derek vs Derek', 'Dr Jekyll vs Mr Hyde', 'Miss Marple versus 2027', 'Bram Stoker Vs The Book Of Revelations', 'Bollywood vs Ol Skool', 'RNB VS Garage', 'Indie V Britpop - ft All 4 Indie & Britpop United', 'Hear\'Say vs Liberty X']) assert.ok(!isFixture(t), t)
})

describe('an id belongs to one source, and is kept exactly', () => {
  const ref = (source: string, source_url: string) => ownRef({ id: 'x', source, source_url, ticketmaster_id: null })!
  test('the same number at two theatres, or two sites of one council source, is two ids', () => {
    const u = 'https://t.example/s#902016AKQVRLDCKCRTGTNG'
    assert.notEqual(refKey(ref('derby_theatre', u)), refKey(ref('nottingham_playhouse', u)))
    const a = ref('derby_council', 'https://www.derbylive.co.uk/whats-on/x/'), b = ref('derby_council', 'https://www.visitderby.co.uk/whats-on/x/')
    assert.equal(sameSource(a, b), false); assert.notEqual(refKey(a), refKey(b))
  })
  test('capitals are kept: two ids that differ only by them stay two', () => {
    assert.notEqual(pageId('https://www.eventbrite.co.uk/e/aBc'), pageId('https://www.eventbrite.co.uk/e/abc'))
    assert.equal(ownRef({ id: 'x', source: null, source_url: null, ticketmaster_id: 'G5vHZ_GxMoE83' })!.id, 'G5vHZ_GxMoE83')
  })
  test('one page address with two starts is not one performance; one provider id is', () => {
    const on = (r: Listing['ref'], time: string): Listing => ({ title: 'Snow White', start: londonToUtcIso('2027-01-02', time), venue: { name: 'Derby Arena', city: 'Derby' }, ref: r })
    const p = ref('derby_council', 'https://www.derbylive.co.uk/whats-on/snow-white/')
    assert.equal(p.basis, 'page'); assert.equal(says(on(p, '13:00'), on(p, '17:00')), 'different')
    const t = ref('derby_theatre', 'https://t.example/s#902016AKQVRLDCKCRTGTNG'); assert.equal(says(on(t, '13:00'), on(t, '17:00')), 'same')
  })
  test('a seller page takes the seller\'s own id from its catalogue, or stays marked as an address', () => {
    const p = ref('see_tickets', 'https://www.awin1.com/pclick.php?p=47170933588&a=2896631&m=7816')
    assert.deepEqual(withSellerId(p, new Map([[`see_tickets/${p.id}`, '47170933588']])), { provider: 'see_tickets', source: 'see_tickets', id: '47170933588' })
    assert.equal(withSellerId(p, new Map())!.basis, 'page')
  })
})

describe('buildings with a plain name', () => {
  const same = (a: string, b: string, city = 'Derby') => { const v = sameBuilding({ name: a, city }, { name: b, city }); assert.equal(sameBuilding({ name: b, city }, { name: a, city }), v); return v }
  test('a town\'s theatre is not every theatre in the town', () => {
    for (const [a, b, c] of [['Derby Theatre', 'Guildhall Theatre', 'Derby'], ['The Courtyard Theatre', 'Lyceum Theatre', 'London'], ['Liverpool Cathedral', 'Metropolitan Cathedral of Christ the King', 'Liverpool'], ['The Brighton Centre', 'Patcham Community Centre', 'Brighton'], ['London Stadium', 'Wembley Stadium', 'London']]) assert.equal(same(a, b, c), null, `${a} / ${b}`)
  })
  test('but it is itself, however it is written', () => {
    for (const [a, b, c] of [['Derby Theatre', 'Derby Theatre, Derby', 'Derby'], ['Manchester Academy', 'Manchester Academy 2', 'Manchester'], ['Nottingham Playhouse', 'Playhouse', 'Nottingham'], ['London Stadium', 'West Ham United at London Stadium', 'London'], ['O2 Academy2 Birmingham', 'O2 Academy Birmingham', 'Birmingham'], ['Royal Concert Hall Nottingham', 'Royal Concert Hall', 'Nottingham']]) assert.equal(same(a, b, c), 'name', `${a} / ${b}`)
  })
  test('the postcode can still say so, more loosely', () => assert.equal(sameBuilding({ name: 'Derby Theatre', city: 'Derby', postcode: 'DE1 2NF' }, { name: 'Rep Theatre', city: 'Derby', postcode: 'DE1 2NF' }), 'postcode'))
})
test('23:59 and midnight are "no time given", not a start', () => {
  assert.equal(londonStartMinutes(londonToUtcIso('2027-06-20', '23:59')), null); assert.equal(londonStartMinutes(londonToUtcIso('2027-06-20', '00:00')), null)
  assert.equal(londonStartMinutes(londonToUtcIso('2027-06-20', '23:00')), 23 * 60)
})
test('buses, parking and camping are not the show; shows that mention them are', () => {
  for (const t of ['Ronan Keating & Blue - Westonbirt Arboretum - Bus', 'Happy Bus Coach: Oasis', 'Rock Oyster 2027 - Shuttle Buses', 'Download 2027 (Car Parking)', '3 Night Camping', 'Creamfields - Coach Travel']) assert.equal(productOf(t), 'package', t)
  for (const t of ['The Magic School Bus Live', 'Coach Party', 'Hotel Chocolat Presents Jazz', 'Bus Stop: A Play', 'The Hotel Inspector Live', 'Train']) assert.equal(productOf(t), 'show', t)
})
test('two pages of one site for one night are one performance; two ids of one seller are a question', () => {
  const at = (provider: 'council' | 'see_tickets', id: string) => ({ title: 'Cinderella', start: londonToUtcIso('2027-03-01', '19:30'), venue: { name: id === 'a' ? 'Derby Theatre' : 'Derby Theatre, Derby', city: 'Derby' }, ref: { provider, source: provider, id } })
  assert.equal(comparePerformance(at('council', 'a'), at('council', 'b')).verdict, 'same'); assert.equal(comparePerformance(at('see_tickets', 'a'), at('see_tickets', 'b')).verdict, 'uncertain')
})
test('"The O2" and "The O2 Arena" are one building; the other O2 venues are not', () => {
  const b = (x: string, y: string) => sameBuilding({ name: x, city: 'London' }, { name: y, city: 'London' })
  assert.equal(b('The O2', 'The O2 Arena'), 'name'); assert.equal(b('The O2 Arena', 'The O2'), 'name')
  for (const [x, y] of [['The O2', 'O2 Academy Brixton'], ['The O2', 'indigo at The O2']]) assert.equal(b(x, y), null, `${x} / ${y}`)
})
