import { test } from 'node:test'
import assert from 'node:assert/strict'
import { teamKey, parseFixtureTitle, matchFixtures } from './plFixtures.ts'

const teams = [{ id: 2, name: 'Aston Villa' }, { id: 13, name: 'Leeds' }, { id: 7, name: 'Coventry City' }, { id: 6, name: 'Chelsea' }, { id: 18, name: "Nott'm Forest" }, { id: 15, name: 'Man City' }, { id: 3, name: 'Bournemouth' }]

test('club names in every spelling the sellers use', () => {
  assert.equal(teamKey('Leeds United'), teamKey('Leeds'))
  assert.equal(teamKey('Manchester City FC'), teamKey('Man City'))
  assert.equal(teamKey('Nottingham Forest'), teamKey("Nott'm Forest"))
  assert.equal(teamKey('AFC Bournemouth'), teamKey('Bournemouth'))
  assert.equal(teamKey('Coventry City FC'), teamKey('Coventry'))
})
test('fixture titles; cups, packages and women\'s games are not league fixtures', () => {
  assert.deepEqual(parseFixtureTitle('Aston Villa vs Leeds United'), { home: 'aston villa', away: 'leeds' })
  assert.deepEqual(parseFixtureTitle('Coventry City FC vs Chelsea FC'), { home: 'coventry', away: 'chelsea' })
  assert.equal(parseFixtureTitle('Aston Villa FC vs Bristol City FC - FA Cup'), null)
  assert.equal(parseFixtureTitle('Venue Premium - Aston Villa vs Leeds'), null)
  assert.equal(parseFixtureTitle('Chelsea Women vs Arsenal Women'), null)
  assert.equal(parseFixtureTitle('Professor Green'), null)
})
test("Geoff's Boxing Day cases: wrong kick-off moves; the 26 Dec copy folds into the 27 Dec page", () => {
  const fixtures = [
    { id: 1, kickoff_time: '2026-12-26T12:30:00Z', team_h: 2, team_a: 13, provisional_start_time: false },
    { id: 2, kickoff_time: '2026-12-27T14:00:00Z', team_h: 7, team_a: 6, provisional_start_time: false },
  ]
  const shows = [
    { id: 'villa', title: 'Aston Villa vs Leeds United', start_date: '2026-12-26T15:00:00Z', sellers: 1, source: 'gigsberg' },
    { id: 'cov26', title: 'Coventry City vs Chelsea', start_date: '2026-12-26T15:00:00Z', sellers: 1, source: 'gigsberg' },
    { id: 'cov27', title: 'Coventry City FC vs Chelsea FC', start_date: '2026-12-27T14:00:00Z', sellers: 1, source: 'stubhub' },
    { id: 'reverse', title: 'Leeds United vs Aston Villa', start_date: '2027-04-10T14:00:00Z', sellers: 1, source: 'gigsberg' },
  ]
  const m = matchFixtures(teams, fixtures, shows)
  assert.equal(m.length, 2)
  assert.deepEqual([m[0].keep.id, m[0].move, m[0].kickoff], ['villa', true, '2026-12-26T12:30:00.000Z'])
  assert.deepEqual([m[1].keep.id, m[1].fold.map(s => s.id), m[1].move], ['cov27', ['cov26'], false])
})
test('provisional or finished fixtures, and a pairing months away, are left alone', () => {
  const shows = [{ id: 'x', title: 'Aston Villa vs Leeds', start_date: '2026-12-26T15:00:00Z', sellers: 1, source: 'gigsberg' }]
  assert.equal(matchFixtures(teams, [{ id: 1, kickoff_time: '2026-12-26T12:30:00Z', team_h: 2, team_a: 13, provisional_start_time: true }], shows).length, 0)
  assert.equal(matchFixtures(teams, [{ id: 1, kickoff_time: '2027-05-01T14:00:00Z', team_h: 2, team_a: 13, provisional_start_time: false }], shows).length, 0)
})
test('the same two clubs two weeks later (a cup tie) is not folded into the league game', () => {
  const fx = [{ id: 1, kickoff_time: '2026-12-29T20:15:00Z', team_h: 9, team_a: 15, provisional_start_time: false }]
  const t = [...teams, { id: 9, name: 'Everton' }]
  const shows = [
    { id: 'league', title: 'Everton vs Manchester City', start_date: '2026-12-29T20:00:00Z', sellers: 1, source: 'gigsberg' },
    { id: 'cup', title: 'Everton vs Manchester City', start_date: '2027-01-11T11:00:00Z', sellers: 1, source: 'gigsberg' },
  ]
  const m = matchFixtures(t, fx, shows)
  assert.deepEqual([m[0].keep.id, m[0].fold.length, m[0].kickoff], ['league', 0, '2026-12-29T20:15:00.000Z'])
})
