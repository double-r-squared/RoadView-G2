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
const ILLINOIS = 'Illinois highway cameras: I-55, I-57, I-74, I-80, I-88, I-90, I-94, I-290, I-294, I-355, US 12, US 41, US 45, IL 83, IL 120, '
  + 'IL 59. Chicago, Lake County, DuPage County, Kane County, Waukegan, Libertyville, Naperville, Schaumburg, Peoria, Pekin, Galesburg, '
  + 'Springfield, Bloomington, Champaign, Joliet, Rockford, Moline, East St. Louis, Kennedy, Dan Ryan, Eisenhower.'
const IOWA = 'Iowa highway cameras: I-80, I-35, I-29, I-380, I-235, I-74, US 20, US 30, US 34, US 218, IA 9, IA 100. '
  + 'Des Moines, Ames, Ankeny, Cedar Rapids, Iowa City, Davenport, Quad Cities, Dubuque, Waterloo, Sioux City, Council Bluffs, '
  + 'Osceola, Mason City, Decorah, Ottumwa, Burlington, Newton, Altoona.'
const KENTUCKY = 'Kentucky highway cameras: I-64, I-65, I-71, I-75, I-24, I-69, I-264, I-265, I-275, I-471, US 23, US 41, KY 80, KY 841. '
  + 'Louisville, Lexington, Covington, Florence, Bowling Green, Elizabethtown, Frankfort, Paducah, Henderson, Hopkinsville, '
  + 'Dixie Highway, Shelbyville Road, Bardstown Road, Grinstead Drive, Jefferson County.'
const NEW_MEXICO = 'New Mexico highway cameras: I-25, I-40, I-10, US 550, US 70, US 285, US 64, NM 528. Albuquerque, Santa Fe, Las Cruces, '
  + 'La Bajada, Glorieta, Raton Pass, Gallup, Tucumcari, Santa Rosa, Moriarty, Edgewood, Sedillo Hill, Clines Corners, Bernalillo, '
  + 'Paseo del Norte, Coors, Rio Bravo, Lordsburg, Espanola, Continental Divide.'
const HINTS: Record<string, string> = { CA: CALIFORNIA, IL: ILLINOIS, IA: IOWA, KY: KENTUCKY, NM: NEW_MEXICO }

export const hint = (state: string | null): string => (HINTS[state ?? ''] ?? WASHINGTON)
