import { escapeXml } from '../ssml/xml'
import type { RecordingSpec } from './recording-spec'

/** One utterance per MP3: one voice, one prosody, no breaks. */
export function buildUtteranceSsml(spec: RecordingSpec): string {
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${spec.language}">` +
    `<voice name="${escapeXml(spec.voice)}"><prosody rate="${escapeXml(spec.rate)}">${escapeXml(spec.text)}</prosody></voice>` +
    '</speak>'
  )
}
