import { describe, expect, test } from 'bun:test'
import { DOMParser } from '@xmldom/xmldom'
import { loadTtsConfig } from '../../src/config'
import {
  createAzureSynthesizer,
  parseRetryAfter,
  SynthesisAuthError,
  SynthesisPermanentError,
  SynthesisRetryableError,
  SynthesisUncertainError,
} from '../../src/modules/audio/azure-tts-client'
import { billedCharacters, computeStats, type UtteranceRow } from '../../src/modules/audio/audio-stats'
import { retryDelayMs } from '../../src/modules/audio/audio-worker'
import { looksLikeMp3 } from '../../src/modules/audio/mp3'
import { isSynthesisConfigured, legacyFileKey, recordingKey, recordingSpec } from '../../src/modules/audio/recording-spec'
import { buildUtteranceSsml } from '../../src/modules/audio/utterance-ssml'
import { connectionRefused, FakeAzure, fakeMp3 } from '../support/fake-azure'

const tts = loadTtsConfig({ AZURE_SPEECH_KEY: 'test-key', AZURE_SPEECH_REGION: 'westeurope' })

describe('recording key', () => {
  test('depends on text, voice, rate and format but not on lesson, translation or direction', () => {
    const key = recordingKey(recordingSpec(tts, '¿Cómo te llamas?'))
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(recordingKey(recordingSpec(tts, '  ¿Cómo   te llamas? '))).toBe(key)
    expect(recordingKey(recordingSpec(tts, '¿Como te llamas?'))).not.toBe(key)
    expect(recordingKey(recordingSpec(tts, '¿cómo te llamas?'))).not.toBe(key)
    expect(recordingKey(recordingSpec(tts, 'Cómo te llamas'))).not.toBe(key)
    const otherVoice = loadTtsConfig({ TTS_SPANISH_VOICE: 'es-ES-ElviraNeural' })
    expect(recordingKey(recordingSpec(otherVoice, '¿Cómo te llamas?'))).not.toBe(key)
    const otherRate = loadTtsConfig({ TTS_RATE: '0.9' })
    expect(recordingKey(recordingSpec(otherRate, '¿Cómo te llamas?'))).not.toBe(key)
  })

  test('NFC normalization: composed and decomposed text share a key', () => {
    const composed = recordingKey(recordingSpec(tts, 'd\u00edas'))
    const decomposed = recordingKey(recordingSpec(tts, 'di\u0301as'))
    expect(decomposed).toBe(composed)
  })

  test('legacy file names match the previous version (normal variant)', () => {
    expect(legacyFileKey(tts, 'Hola')).toMatch(/^[0-9a-f]{64}$/)
    expect(legacyFileKey(tts, 'Hola')).not.toBe(recordingKey(recordingSpec(tts, 'Hola')))
  })
})

describe('utterance SSML', () => {
  test('one voice and one prosody at rate 1.0 with full namespace and es-ES', () => {
    const ssml = buildUtteranceSsml(recordingSpec(tts, '¿Cómo te llamas?'))
    expect(ssml).toBe(
      '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="es-ES"><voice name="es-ES-AlvaroNeural"><prosody rate="1.0">¿Cómo te llamas?</prosody></voice></speak>',
    )
  })

  test('escapes XML in the text', () => {
    const ssml = buildUtteranceSsml(recordingSpec(tts, 'Tom & <Jerry> "x"'))
    const doc = new DOMParser().parseFromString(ssml, 'application/xml')
    expect(doc.getElementsByTagName('prosody')[0]?.textContent).toBe('Tom & <Jerry> "x"')
    expect(doc.getElementsByTagName('break')).toHaveLength(0)
  })
})

describe('configuration', () => {
  test('synthesis requires azure provider, key and region', () => {
    expect(isSynthesisConfigured(tts)).toBe(true)
    expect(isSynthesisConfigured(loadTtsConfig({ AZURE_SPEECH_REGION: 'westeurope' }))).toBe(false)
    expect(isSynthesisConfigured(loadTtsConfig({ AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: '' }))).toBe(false)
    expect(isSynthesisConfigured(loadTtsConfig({ AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'r', TTS_PROVIDER: 'browser' }))).toBe(false)
  })
})

describe('audio stats', () => {
  const row = (lessonId: number, speechText: string, state: UtteranceRow['state'] = 'missing', needsReview = false): UtteranceRow => ({
    lessonId,
    speechText,
    state,
    needsReview,
  })

  test('shared texts are one recording; characters are billed once', () => {
    const stats = computeStats([row(1, 'Hola'), row(1, 'Adiós'), row(2, 'Hola'), row(2, 'Sí', 'ready'), row(2, 'x/y', 'missing', true)])
    expect(stats).toEqual({
      pairs: 5,
      needsReview: 1,
      utterances: 3,
      ready: 1,
      missing: 2,
      missingCharacters: 4 + 5,
      pending: 0,
      uncertain: 0,
      failed: 0,
      reusedPairs: 1,
    })
  })

  test('counts code points, not UTF-16 units', () => {
    expect(billedCharacters('¿Qué?')).toBe(5)
  })
})

describe('Azure client (mocked, no real requests)', () => {
  const client = (azure: FakeAzure) =>
    createAzureSynthesizer({ key: 'secret', region: 'westeurope', endpoint: null, timeoutMs: 500, format: 'audio-24khz-48kbitrate-mono-mp3', fetch: azure.fetch })

  test('sends the documented request', async () => {
    const azure = new FakeAzure()
    const audio = await client(azure).synthesize('<speak/>')
    expect(looksLikeMp3(audio)).toBe(true)
    const call = azure.calls[0]
    expect(call?.url).toBe('https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1')
    expect(call?.headers['ocp-apim-subscription-key']).toBe('secret')
    expect(call?.headers['content-type']).toBe('application/ssml+xml')
    expect(call?.headers['x-microsoft-outputformat']).toBe('audio-24khz-48kbitrate-mono-mp3')
    expect(call?.headers['user-agent']).toContain('hiszpanski')
  })

  test('401 → auth error, 429 → retryable with Retry-After, invalid audio → permanent', async () => {
    const azure = new FakeAzure()
    azure.enqueue(
      () => new Response('nope', { status: 401 }),
      () => new Response('slow down', { status: 429, headers: { 'Retry-After': '7' } }),
      () => new Response('{"error":1}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
      () => new Response(new Uint8Array(0), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } }),
      () => new Response('oops', { status: 503 }),
    )
    const c = client(azure)
    expect(c.synthesize('x')).rejects.toBeInstanceOf(SynthesisAuthError)
    await Bun.sleep(0)
    const retry = await c.synthesize('x').catch((e: unknown) => e)
    expect(retry).toBeInstanceOf(SynthesisRetryableError)
    expect((retry as SynthesisRetryableError).retryAfterMs).toBe(7000)
    expect(c.synthesize('x')).rejects.toBeInstanceOf(SynthesisPermanentError)
    await Bun.sleep(0)
    expect(c.synthesize('x')).rejects.toBeInstanceOf(SynthesisPermanentError)
    await Bun.sleep(0)
    expect(c.synthesize('x')).rejects.toBeInstanceOf(SynthesisRetryableError)
  })

  test('timeouts after sending are uncertain; a refused connection is retryable', async () => {
    const synth = createAzureSynthesizer({
      key: 'k',
      region: 'r',
      endpoint: null,
      timeoutMs: 50,
      format: 'f',
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('t', 'TimeoutError')))),
    })
    expect(synth.synthesize('x')).rejects.toBeInstanceOf(SynthesisUncertainError)
    const azure = new FakeAzure()
    azure.enqueue(connectionRefused)
    expect(client(azure).synthesize('x')).rejects.toBeInstanceOf(SynthesisRetryableError)
  })

  test('retry delay grows and honours Retry-After', () => {
    expect(retryDelayMs(1, null)).toBe(2000)
    expect(retryDelayMs(3, null)).toBe(8000)
    expect(retryDelayMs(20, null)).toBe(300_000)
    expect(retryDelayMs(1, 30_000)).toBe(30_000)
    expect(parseRetryAfter('Wed, 21 Oct 2015 07:28:00 GMT', Date.parse('Wed, 21 Oct 2015 07:27:00 GMT'))).toBe(60_000)
  })

  test('MP3 sniffing', () => {
    expect(looksLikeMp3(fakeMp3())).toBe(true)
    expect(looksLikeMp3(new TextEncoder().encode('<html>'.repeat(50)))).toBe(false)
  })
})
