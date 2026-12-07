import express from 'express'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import setUpLocalisation from '../middleware/setUpLocalisation'
import nunjucksSetup from './nunjucksSetup'

const app = express()
app.use(cookieParser())
app.use(setUpLocalisation())
nunjucksSetup(app)
app.get('/outcome/:type', (req, res) => {
  res.render('pages/submission/liveness/outcome', { submissionId: 'test', outcomeType: req.params.type })
})
app.get('/screen/:name', (req, res) => {
  const views: Record<string, string> = {
    inform: 'pages/submission/liveness/inform',
    video: 'pages/submission/liveness/fallback/record',
    'video-inform': 'pages/submission/liveness/fallback/inform',
    record: 'pages/submission/liveness/record',
    nomatch: 'pages/submission/no-match-found',
    result: 'pages/submission/liveness/view',
  }
  res.render(views[req.params.name], { submissionId: 'test', formData: {}, isLive: true, autoVerifyResult: 'MATCH' })
})

const decode = (html: string) => html.replace(/&#39;/g, "'").replace(/\s+/g, ' ')
const title = (html: string) => decode(html.match(/<title>([\s\S]*?)<\/title>/)![1]).trim()

describe('existing page titles and ARIA labels', () => {
  it.each([
    ['match', 'We have confirmed this is you', 'Rydym wedi cadarnhau mai chi yw hwn'],
    ['live-no-match', 'We cannot confirm this is you', 'Ni allwn gadarnhau mai chi yw hwn'],
    ['not-live-match', 'We cannot confirm your identity', 'Ni allwn gadarnhau eich hunaniaeth'],
    ['not-live-no-match', "There's been a problem with your identity check", "Bu problem gyda'ch gwiriad hunaniaeth"],
    ['timeout', "There's been a problem with your identity check", "Bu problem gyda'ch gwiriad hunaniaeth"],
    ['cancelled', 'We could not complete your identity check', 'Ni allwn gwblhau eich gwiriad hunaniaeth'],
    ['connection-timeout', 'Check your internet connection', "Gwiriwch eich cysylltiad â'r rhyngrwyd"],
    ['multiple-faces', "There's been a problem with your identity check", "Bu problem gyda'ch gwiriad hunaniaeth"],
    ['camera-framerate', "There's been a problem with your identity check", "Bu problem gyda'ch gwiriad hunaniaeth"],
    ['landscape', 'Something went wrong with the system', "Aeth rhywbeth o'i le gyda'r system"],
  ])('translates the existing %s outcome title', async (outcome, en, cy) => {
    const english = await request(app).get(`/outcome/${outcome}`).expect(200)
    const welsh = await request(app).get(`/outcome/${outcome}`).set('Cookie', 'lang=cy').expect(200)
    expect(title(english.text)).toBe(`${en} - Check in with your probation officer`)
    expect(title(welsh.text)).toBe(`${cy} - Cysylltwch â'ch swyddog prawf`)
    expect(english.text).toContain('aria-label="Service information"')
    expect(english.text).toContain('aria-label="Feedback banner"')
    expect(welsh.text).toContain('aria-label="Gwybodaeth cyflwyno"')
    expect(welsh.text).toContain('aria-label="Baner adborth"')
    expect(welsh.text).toContain('Cyfarfod diweddaru gyda’ch swyddog prawf')
  })

  it.each([
    ['inform', 'Cadarnhau eich hunaniaeth', 'Cadarnhau pwy ydych chi'],
    ['video-inform', 'Eich bod yn cwblhau gwiriad hunaniaeth drwy fideo', 'Cwblhau gwiriad hunaniaeth drwy fideo'],
    ['video', 'Gwiriad hunaniaeth drwy fideo', 'Gwiriad hunaniaeth drwy fideo'],
    ['nomatch', "Ni chanfuwyd unrhyw ganlyniadau sy'n cyd-fynd", 'Ni chanfuwyd unrhyw beth sy’n cyd-fynd'],
    ['result', 'Rydym wedi cadarnhau mai chi yw hwn', 'Rydym wedi cadarnhau mai chi sydd yno'],
  ])('keeps the %s title separate from its heading', async (screen, pageTitle, heading) => {
    const res = await request(app).get(`/screen/${screen}`).set('Cookie', 'lang=cy').expect(200)
    expect(title(res.text)).toBe(`${pageTitle} - Cysylltwch â'ch swyddog prawf`)
    expect(decode(res.text)).toMatch(new RegExp(`<h1 class="govuk-heading-l">\\s*${heading}\\s*</h1>`))
  })

  it('supplies translated titles for existing loading and backup result screens', async () => {
    const res = await request(app).get('/screen/video').set('Cookie', 'lang=cy').expect(200)
    const html = decode(res.text)
    for (const prefix of [
      'Gwirio mai chi yw hwn',
      'Rydym wedi cadarnhau mai chi yw hwn',
      'Ni allwn gadarnhau mai chi yw hwn',
    ]) {
      expect(html).toContain(`data-page-title="${prefix} - Cysylltwch â'ch swyddog prawf"`)
    }
    const record = await request(app).get('/screen/record').set('Cookie', 'lang=cy').expect(200)
    expect(decode(record.text)).toContain(`data-page-title="Gwirio mai chi yw hwn - Cysylltwch â'ch swyddog prawf"`)
  })

  it.each([
    ['en', 'We cannot confirm this is you because an error occurred - Check in with your probation officer'],
    ['cy', "Ni allwn gadarnhau mai chi sydd yno oherwydd digwyddodd gwall - Cysylltwch â'ch swyddog prawf"],
  ])('supplies the %s title on the fallback error screen', async (language, pageTitle) => {
    const res = await request(app).get('/screen/video').set('Cookie', `lang=${language}`).expect(200)
    const errorScreen = decode(res.text).match(/<div[^>]*id="fallbackErrorScreen"[^>]*>/)
    expect(errorScreen?.[0]).toContain(`data-page-title="${pageTitle}"`)
  })
})
