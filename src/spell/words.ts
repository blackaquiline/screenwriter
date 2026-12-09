/**
 * Words the spell checker always accepts: screenplay terms and the spoken English that
 * dialogue is full of. Lowercase; compared without case.
 */
export const SCREENPLAY_WORDS = new Set(
  `
int ext est i/e cont'd cont'd. contd cont pov vo v.o os o.s oc o.c sfx vfx mos ecu cu mcu ms ws ots bg fg b.g f.g
intercut prelap pre-lap insert super montage flashback flashforward chyron subtitle subtitles subtitled filtered
smash dissolve fade fades dolly pan tilt crane steadicam handheld wipe iris freeze-frame
continuous later simultaneous establishing aerial angle reverse vantage
o.s. v.o. o.c. b.g. f.g. ext. int. est.
`
    .split(/\s+/)
    .filter(Boolean),
)

export const SPOKEN_WORDS = new Set(
  `
gonna wanna gotta kinda sorta dunno lemme gimme gotcha betcha whatcha y'all ya yah yeah yeh nah naw yep yup nope
uh um uhh umm uhm hmm hmmm mm mmm mhm uh-huh uh-oh huh whoa woah okay ok ugh aww aw ow ouch oops shh shhh psst
ha haha hahaha heh hehe hey yo jeez geez gosh dang darn freakin friggin frickin cuz 'cause c'mon ma'am g'night
outta lotta coulda woulda shoulda musta oughta hafta tryna finna ain't innit whaddya whaddaya d'you dontcha wassup
sup kiddo ahh ahhh ah eh ew eww yikes yay woo woohoo hooray nuh uh-uh mm-hmm mm-hm hm duh meh bleh blah pfft tsk
y'know ya'll 'em 'til 'bout 'round 'nuff 'kay 'sup 'scuse
`
    .split(/\s+/)
    .filter(Boolean),
)

/** Common misspellings and the word they almost always mean. Ranked first when they match. */
export const COMMON_FIXES: Record<string, string> = {
  teh: 'the',
  hte: 'the',
  thier: 'their',
  recieve: 'receive',
  recieved: 'received',
  beleive: 'believe',
  belive: 'believe',
  definately: 'definitely',
  definatly: 'definitely',
  seperate: 'separate',
  seperately: 'separately',
  occured: 'occurred',
  occurence: 'occurrence',
  wierd: 'weird',
  untill: 'until',
  alot: 'a lot',
  freind: 'friend',
  freinds: 'friends',
  goverment: 'government',
  wich: 'which',
  accomodate: 'accommodate',
  acheive: 'achieve',
  adress: 'address',
  begining: 'beginning',
  calender: 'calendar',
  collegue: 'colleague',
  comming: 'coming',
  concious: 'conscious',
  embarass: 'embarrass',
  enviroment: 'environment',
  existance: 'existence',
  foriegn: 'foreign',
  gaurd: 'guard',
  happend: 'happened',
  independant: 'independent',
  knowlege: 'knowledge',
  liason: 'liaison',
  millenium: 'millennium',
  neccessary: 'necessary',
  necesary: 'necessary',
  noticable: 'noticeable',
  occassion: 'occasion',
  persistant: 'persistent',
  posession: 'possession',
  publically: 'publicly',
  realy: 'really',
  reccomend: 'recommend',
  recomend: 'recommend',
  refered: 'referred',
  relevent: 'relevant',
  rythm: 'rhythm',
  sieze: 'seize',
  succesful: 'successful',
  sucessful: 'successful',
  suprise: 'surprise',
  tommorow: 'tomorrow',
  tommorrow: 'tomorrow',
  tomorow: 'tomorrow',
  tounge: 'tongue',
  truely: 'truly',
  unfortunatly: 'unfortunately',
  wether: 'whether',
  whereever: 'wherever',
  youre: "you're",
  dont: "don't",
  cant: "can't",
  im: "I'm",
  ive: "I've",
  didnt: "didn't",
  doesnt: "doesn't",
  isnt: "isn't",
  wasnt: "wasn't",
  werent: "weren't",
  arent: "aren't",
  couldnt: "couldn't",
  wouldnt: "wouldn't",
  shouldnt: "shouldn't",
  hasnt: "hasn't",
  havent: "haven't",
  hadnt: "hadn't",
  thats: "that's",
  whats: "what's",
  theyre: "they're",
  theyve: "they've",
  youve: "you've",
  youll: "you'll",
  itll: "it'll",
  lets: "let's",
  heres: "here's",
  theres: "there's",
  wheres: "where's",
  whos: "who's",
  aint: "ain't",
  yall: "y'all",
  arguement: 'argument',
  basicly: 'basically',
  becuase: 'because',
  beacuse: 'because',
  becasue: 'because',
  buisness: 'business',
  carribean: 'Caribbean',
  cemetary: 'cemetery',
  commited: 'committed',
  completly: 'completely',
  curiousity: 'curiosity',
  disapear: 'disappear',
  dissapear: 'disappear',
  disapoint: 'disappoint',
  dissapoint: 'disappoint',
  finaly: 'finally',
  fourty: 'forty',
  glamourous: 'glamorous',
  grammer: 'grammar',
  harrass: 'harass',
  immediatly: 'immediately',
  interupt: 'interrupt',
  irresistable: 'irresistible',
  jist: 'gist',
  lenght: 'length',
  libary: 'library',
  lisence: 'license',
  maintainance: 'maintenance',
  mischevious: 'mischievous',
  mispell: 'misspell',
  neice: 'niece',
  peice: 'piece',
  perseverence: 'perseverance',
  playwrite: 'playwright',
  prefered: 'preferred',
  probly: 'probably',
  pronounciation: 'pronunciation',
  questionaire: 'questionnaire',
  recieving: 'receiving',
  rember: 'remember',
  remeber: 'remember',
  resturant: 'restaurant',
  restaraunt: 'restaurant',
  sargent: 'sergeant',
  shoudl: 'should',
  sincerly: 'sincerely',
  speach: 'speech',
  strenght: 'strength',
  tatoo: 'tattoo',
  threshhold: 'threshold',
  tomatos: 'tomatoes',
  potatos: 'potatoes',
  twelth: 'twelfth',
  tyrany: 'tyranny',
  vaccuum: 'vacuum',
  vacume: 'vacuum',
  wierdo: 'weirdo',
  writting: 'writing',
  writen: 'written',
  yeild: 'yield',
  thru: 'through',
  becomeing: 'becoming',
  begginning: 'beginning',
  goint: 'going',
  waht: 'what',
  taht: 'that',
  adn: 'and',
  nad: 'and',
  jsut: 'just',
  knwo: 'know',
  konw: 'know',
  dosent: "doesn't",
  dosnt: "doesn't",
  ofcourse: 'of course',
  infront: 'in front',
  aswell: 'as well',
  incase: 'in case',
}

/**
 * Modern, film-industry and literary words that the SCOWL dictionaries miss. "word/model"
 * gives the word the same endings as model (plurals, -ing, possessives).
 */
export const EXTRA_WORDS = `
liminality petrichor diegetic nondiegetic non-diegetic extradiegetic sonder noir/door noirs neo-noir mise-en-scène mise-en-scene
showrunner/runner crossfade/fade jumpcut/cut worldbuilding logline/line storyboard/board voiceover/over antihero/hero antiheroine/heroine
screenwriting/writing screenwriter/writer teleplay/play miniseries docuseries biopic/topic rom-com dramedy/comedy cliffhanger/hanger
greenlight/light greenlit showrun/run showrunning table-read/read callsheet/sheet slugline/line prelap/lap postlap/lap smash-cut/cut
whip-pan/pan oner/owner steadicam/camera dolly-zoom/zoom keyframe/frame CGI VFX SFX ADR Foley
livestream/stream livestreaming livestreamer/streamer vlog/blog vlogger/blogger vlogging influencer/teacher dashcam/camera bodycam/camera
hangry adulting yeet yeeted onesie/hoodie wifi Wi-Fi WiFi TikTok/clock TikToker Uber/user Lyft FaceTime/time FaceTimed FaceTiming
Instagram/program Insta Snapchat/chat Venmo PayPal Airbnb/bed Spotify Netflix Hulu YouTube/tube YouTuber/user Zoom/room Slack/back
iPad/pad iPhone/phone AirPods/pods Bluetooth Gmail/mail Google/doodle googled googling emoji/hero emojis selfie/movie selfies
smartwatch/watch smartphones/phones touchscreen/screen ringtone/tone voicemail/mail sexting gaslighting/lighting gaslit gaslighter/lighter
ghosted ghosting doomscroll/scroll doomscrolling bingeable binge-watch/watch binge-watching rideshare/share crowdfund/fund crowdfunding
cryptocurrency/currency crypto bitcoin/coin blockchain/chain deepfake/fake chatbot/bot ransomware malware spyware hashtag/tag podcaster/caster
cosplay/play cosplayer/player fandom/random fanfic/topic stan/man stanned stanning rizz bae lowkey highkey sus vibe/tribe vibey vibing
bougie/goalie normie/movie frenemy/enemy staycation/vacation glamping bromance/romance mansplain/explain mansplaining manspreading
microaggression/aggression cisgender nonbinary non-binary genderqueer Latinx BIPOC LGBTQ
okay'd OK'd OKs okaying uh-huh mm-hmm uh-oh huh-uh nuh-uh shh shush/hush
`
  .split(/\s+/)
  .filter(Boolean)
