// Unrelated browser tests opt out; dedicated consent tests start with empty storage.
export const voiceDeclinedStorage = {
  cookies: [],
  origins: [{ origin: 'http://127.0.0.1:4173', localStorage: [{ name: 'deepcook-voice-consent', value: 'declined' }] }],
}
