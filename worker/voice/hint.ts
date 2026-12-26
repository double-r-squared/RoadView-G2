// Names Whisper is likely to hear. Used by the Worker and the dev server.
// Whisper reads only the last 224 tokens of it.
const WASHINGTON = 'Washington highway cameras: I-5, I-90, I-405, SR 520, SR 99, SR 167, US 2, US 12, US 101. '
  + 'Snoqualmie Pass, Stevens Pass, Blewett Pass, White Pass, Seattle, Tacoma Narrows, Puyallup, Olympia, Everett, '
  + 'Bellevue, Issaquah, Bellingham, Mukilteo, Edmonds, Kingston, Bremerton, Sequim, Cle Elum, Ellensburg, '
  + 'Yakima, Wenatchee, Spokane.'
const CALIFORNIA = 'California highway cameras: I-5, I-10, I-15, I-80, I-210, I-280, I-405, I-580, I-680, I-880, SR 1, SR 99, '
  + 'US 50, US 101, US 395. Truckee, Donner Summit, Tahoe, Sacramento, Bay Bridge, San Francisco, Oakland, San Jose, '
  + 'Gilroy, Santa Cruz, Monterey, Fresno, Bakersfield, Tejon, Grapevine, Santa Barbara, Ventura, Los Angeles, '
  + 'Cajon Pass, Anaheim, Riverside, San Diego, Eureka, Redding, Shasta, Mammoth Lakes.'

export const hint = (state: string | null): string => (state === 'CA' ? CALIFORNIA : WASHINGTON)
