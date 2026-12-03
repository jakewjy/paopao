import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./popular.css";
import "./newgames.css";

type Phase = "idle" | "playing" | "done";

const BEST_KEY = "paopao:popular:typingspeed:best";

/** 常见英文单词池：全部为 3–8 字母高频词，打起来顺手。 */
const WORDS: readonly string[] = [
  "the", "time", "year", "people", "way", "day", "man", "thing", "woman",
  "life", "child", "world", "school", "state", "family", "student", "group",
  "country", "problem", "hand", "part", "place", "case", "week", "company",
  "system", "program", "question", "work", "government", "number", "night",
  "point", "home", "water", "room", "mother", "area", "money", "story",
  "fact", "month", "lot", "right", "study", "book", "eye", "job", "word",
  "business", "issue", "side", "kind", "head", "house", "service", "friend",
  "father", "power", "hour", "game", "line", "end", "member", "law",
  "car", "city", "name", "team", "minute", "idea", "kid", "body",
  "information", "back", "parent", "face", "others", "level", "office",
  "door", "health", "person", "art", "war", "history", "party", "result",
  "change", "morning", "reason", "research", "girl", "guy", "moment",
  "air", "teacher", "force", "education", "about", "above", "across",
  "after", "again", "against", "almost", "alone", "along", "already",
  "also", "although", "always", "among", "animal", "another", "answer",
  "around", "arrive", "ask", "aunt", "autumn", "away", "baby", "back",
  "bad", "bag", "ball", "bank", "bath", "be", "bear", "beat", "beautiful",
  "bed", "beer", "before", "begin", "behave", "behind", "believe", "bell",
  "belong", "below", "belt", "bench", "best", "better", "between", "beyond",
  "big", "bike", "bill", "bird", "birth", "black", "blade", "blame",
  "bland", "blank", "blast", "bleed", "blend", "bless", "blind", "block",
  "blood", "blow", "blue", "board", "boat", "body", "boil", "bold", "bone",
  "bonus", "book", "boot", "border", "born", "borrow", "both", "bother",
  "bottle", "bottom", "bounce", "box", "boy", "brain", "brake", "branch",
  "brave", "bread", "break", "breath", "breeze", "bridge", "bright",
  "bring", "broad", "brother", "brown", "brush", "bubble", "budget",
  "build", "bullet", "bunch", "burn", "burst", "bus", "bush", "business",
  "busy", "but", "butter", "button", "buy", "cabin", "cable", "cake",
  "calc", "call", "calm", "camera", "camp", "canal", "cancel", "candle",
  "candy", "capable", "carbon", "card", "care", "cargo", "carry", "case",
  "cash", "castle", "casual", "catch", "cause", "ceiling", "center",
  "central", "century", "certain", "chain", "chair", "chalk", "chance",
  "change", "chapter", "charm", "chart", "chase", "cheap", "check",
  "cheer", "chess", "chest", "chicken", "chief", "child", "chill", "choice",
  "choose", "church", "circle", "circuit", "city", "civil", "claim",
  "clap", "clarify", "class", "clean", "clear", "clerk", "clever", "click",
  "client", "cliff", "climb", "clinic", "clock", "close", "cloth", "cloud",
  "club", "clue", "coach", "coal", "coast", "code", "coffee", "coin",
  "cold", "collar", "collect", "college", "colony", "color", "column",
  "comb", "combine", "come", "comfort", "comic", "command", "comment",
  "common", "compact", "company", "compare", "compete", "complete",
  "complex", "concept", "concern", "confirm", "conflict", "confuse",
  "connect", "consider", "consist", "contact", "contain", "content",
  "contest", "context", "control", "convert", "cooking", "cool", "copy",
  "core", "corn", "corner", "correct", "cost", "cotton", "couch", "count",
  "country", "couple", "course", "court", "cousin", "cover", "crack",
  "craft", "crash", "crazy", "cream", "create", "credit", "crew", "crisp",
  "critic", "crop", "cross", "crowd", "crown", "cruel", "crush", "cry",
  "crystal", "cube", "culture", "cup", "curious", "current", "curtain",
  "custom", "customer", "cycle", "daily", "damage", "damp", "dance",
  "danger", "dare", "dark", "data", "date", "daughter", "day", "dead",
  "deal", "dear", "death", "debate", "debt", "decade", "decide", "deep",
  "deer", "defeat", "defend", "define", "degree", "delay", "delete",
  "delicate", "delight", "deliver", "demand", "dense", "depend", "deploy",
  "design", "desire", "desk", "despair", "despite", "detail", "detect",
  "develop", "device", "devote", "diagram", "dialog", "diary", "dice",
  "diet", "differ", "digital", "dinner", "direct", "dirt", "disagree",
  "discover", "dish", "disk", "dismiss", "display", "distance", "divide",
  "doctor", "document", "dollar", "domain", "donkey", "double", "doubt",
  "dough", "down", "dozen", "draft", "drag", "dragon", "drain", "drama",
  "drawer", "dream", "dress", "drift", "drink", "drive", "drop", "drown",
  "drug", "drum", "dry", "duck", "dust", "duty", "eager", "eagle", "early",
  "earth", "east", "easy", "echo", "edge", "edit", "effect", "effort",
  "egg", "eight", "either", "elbow", "elder", "elect", "elegant",
  "element", "elephant", "eleven", "elite", "else", "email", "ember",
  "empty", "enable", "enemy", "energy", "engine", "enjoy", "enough",
  "ensure", "enter", "entire", "envelope", "envy", "equal", "equip",
  "error", "escape", "essay", "estate", "estimate", "even", "event",
  "every", "evolve", "exact", "example", "exceed", "excellent", "except",
  "exchange", "excite", "excuse", "executive", "exhibit", "exist",
  "expand", "expect", "expert", "explain", "explore", "export", "expose",
  "extra", "fabric", "face", "fact", "factor", "fail", "fair", "faith",
  "fall", "false", "fame", "family", "famous", "fancy", "fantasy",
  "farmer", "fashion", "fast", "fat", "fate", "fault", "favor", "fear",
  "feast", "feather", "feature", "fee", "feed", "feel", "female", "fence",
  "ferry", "fever", "few", "fiber", "field", "fierce", "fifteen", "fight",
  "figure", "file", "fill", "film", "filter", "final", "finger", "finish",
  "fire", "firm", "first", "fish", "fist", "fit", "five", "fix", "flag",
  "flake", "flame", "flash", "flat", "flavor", "flee", "flesh", "flight",
  "float", "flock", "flood", "floor", "flour", "flow", "flower", "fluent",
  "fluid", "flush", "focus", "fold", "follow", "food", "force", "forest",
  "forget", "fork", "form", "fortune", "forward", "fossil", "foster",
  "found", "frame", "fresh", "friend", "fringe", "frost", "frown", "fruit",
  "fuel", "full", "fun", "function", "fund", "funny", "furnace", "fury",
  "future", "gadget", "gain", "galaxy", "gallery", "game", "gamma",
  "garage", "garden", "garlic", "gas", "gate", "gather", "gauge", "gear",
  "gender", "general", "gentle", "genuine", "gesture", "ghost", "giant",
  "gift", "ginger", "giraffe", "girl", "glad", "glance", "glass", "glide",
  "globe", "glove", "glow", "glue", "goal", "goat", "gold", "golf",
  "good", "gospel", "gossip", "govern", "grab", "grace", "grade", "grain",
  "grand", "grant", "grape", "grasp", "grass", "grave", "gravity",
  "gravy", "great", "green", "greet", "grid", "grief", "grill", "grin",
  "grip", "groan", "grocery", "ground", "group", "grove", "grow", "guard",
  "guess", "guest", "guide", "guilt", "guitar", "gun", "gutter", "habit",
  "hair", "half", "hall", "hamburger", "hammer", "hand", "handle", "hang",
  "happen", "harbor", "hard", "harm", "harvest", "hat", "hatch", "hate",
  "haven", "hawk", "hay", "hazard", "head", "heal", "health", "heap",
  "hear", "heart", "heat", "heaven", "hedge", "heel", "height", "helmet",
  "help", "hen", "herb", "here", "hero", "hidden", "hide", "high", "hike",
  "hill", "hint", "hire", "hobby", "hockey", "hold", "hole", "holiday",
  "hollow", "home", "honey", "honor", "hood", "hook", "hope", "horizon",
  "horn", "horse", "hospital", "host", "hotel", "hour", "house", "hover",
  "how", "hug", "huge", "human", "humble", "humor", "hunger", "hunt",
  "hurry", "hurt", "husband", "hut", "hydro", "ice", "icon", "idea",
  "ideal", "identify", "idle", "igloo", "ignite", "image", "imagine",
  "imitate", "impact", "import", "impose", "impress", "improve", "impulse",
  "inch", "include", "income", "increase", "index", "indoor", "infant",
  "inform", "inject", "injure", "inland", "inner", "input", "insect",
  "inside", "insist", "inspect", "install", "instance", "instead",
  "instinct", "institute", "instruct", "instrument", "insult", "insurance",
  "intact", "intend", "interest", "internal", "internet", "interview",
  "into", "introduce", "invade", "invent", "invest", "invite", "involve",
  "iron", "island", "issue", "item", "ivory", "jacket", "jade", "jail",
  "jam", "janitor", "jar", "jazz", "jealous", "jeans", "jeep", "jet",
  "jewel", "job", "jog", "join", "joint", "joke", "journal", "joy",
  "judge", "juice", "jumbo", "jump", "jungle", "junior", "jury", "just",
  "kangaroo", "keen", "keep", "kettle", "key", "keyboard", "kick", "kid",
  "kill", "kilogram", "kind", "king", "kiss", "kit", "kitchen", "kite",
  "kitten", "knee", "knife", "knit", "knob", "knock", "knot", "know",
  "labor", "lace", "lack", "ladder", "lake", "lamp", "land", "lane",
  "language", "lantern", "lap", "laptop", "large", "laser", "last",
  "late", "laugh", "launch", "laundry", "law", "lawn", "lawyer", "layer",
  "lazy", "lead", "leaf", "league", "lean", "learn", "lease", "leather",
  "leave", "lecture", "left", "legal", "legend", "leisure", "lemon",
  "lend", "length", "lens", "less", "lesson", "letter", "level", "lever",
  "library", "license", "lid", "life", "lift", "light", "like", "lily",
  "limb", "limit", "line", "link", "lion", "lip", "liquid", "list",
  "listen", "liter", "little", "live", "lizard", "load", "loaf", "loan",
  "lobby", "local", "locate", "lock", "lodge", "logic", "lonely", "long",
  "look", "loop", "loose", "lord", "loss", "lost", "lot", "lotus", "loud",
  "love", "low", "loyal", "luck", "luggage", "lumber", "lunar", "lunch",
  "lung", "luxury", "machine", "magic", "magnet", "mailbox", "major",
  "make", "mammal", "manage", "mandate", "mango", "manner", "manual",
  "maple", "marble", "march", "margin", "marine", "mark", "market",
  "marriage", "mass", "master", "mat", "match", "material", "math",
  "matrix", "matter", "mature", "maxim", "maybe", "mayor", "meadow",
  "meal", "mean", "measure", "meat", "mechanic", "medal", "media",
  "medical", "meet", "mellow", "melon", "member", "memory", "mend",
  "mental", "mention", "menu", "mercy", "merely", "merge", "merit",
  "merry", "mesh", "message", "metal", "method", "meter", "midnight",
  "might", "mild", "milk", "mill", "million", "mind", "mine", "minor",
  "minute", "miracle", "mirror", "mistake", "mix", "mixture", "mobile",
  "model", "modern", "modest", "moment", "monarch", "money", "monitor",
  "monkey", "month", "moral", "morning", "mosaic", "mosquito", "most",
  "mother", "motion", "motor", "mount", "mouse", "mouth", "move", "movie",
  "much", "mud", "muffin", "mug", "multiply", "museum", "music", "must",
  "mutual", "myself", "mystery", "myth", "nail", "naive", "name",
  "napkin", "narrow", "nation", "native", "nature", "navy", "near",
  "neat", "necessary", "neck", "need", "needle", "negative", "nephew",
  "nerve", "nest", "net", "network", "neutral", "never", "new", "news",
  "next", "nice", "niche", "niece", "night", "nine", "noble", "nobody",
  "nod", "noise", "noodle", "normal", "north", "nose", "not", "note",
  "nothing", "notice", "novel", "now", "nuclear", "number", "nurse",
  "nut", "oak", "obey", "object", "observe", "obtain", "obvious",
  "occasion", "occupy", "ocean", "octopus", "odd", "offend", "offer",
  "office", "often", "oil", "okay", "old", "olive", "olympic", "omit",
  "once", "one", "onion", "online", "only", "open", "opera", "opinion",
  "oppose", "option", "orange", "orbit", "orchard", "orchestra", "order",
  "ordinary", "organ", "orient", "origin", "ornament", "other", "otter",
  "ounce", "our", "outdoor", "outer", "output", "outside", "oval", "oven",
  "over", "own", "oxygen", "oyster", "pace", "pack", "page", "pain",
  "paint", "pair", "palace", "pale", "palm", "pan", "panda", "panel",
  "panic", "paper", "parade", "parent", "park", "parrot", "part",
  "partly", "party", "pass", "passage", "passenger", "passport", "past",
  "pasta", "paste", "pastry", "patch", "path", "patience", "patient",
  "pattern", "pause", "pay", "payment", "peace", "peach", "peak",
  "peanut", "pearl", "pebble", "pedal", "pen", "penalty", "pencil",
  "people", "pepper", "percent", "perfect", "perform", "perhaps",
  "period", "permit", "person", "pet", "phase", "phone", "photo",
  "phrase", "physical", "piano", "pick", "picture", "pie", "piece",
  "pig", "pigeon", "pilgrim", "pillar", "pillow", "pilot", "pin",
  "pine", "pink", "pint", "pioneer", "pipe", "pistol", "pitch", "pizza",
  "place", "plague", "plain", "plan", "plane", "planet", "plank", "plant",
  "plastic", "plate", "platform", "play", "player", "plaza", "plead",
  "please", "pledge", "plenty", "plot", "plug", "plum", "plunge", "plus",
  "pocket", "poem", "poet", "point", "pole", "police", "policy", "polish",
  "polite", "pollute", "pond", "pony", "pool", "poor", "popcorn", "popular",
  "porch", "port", "portion", "portrait", "position", "positive",
  "possible", "post", "posture", "potato", "pottery", "pouch", "pound",
  "pour", "poverty", "powder", "power", "practice", "praise", "pray",
  "preach", "prefer", "pregnant", "prepare", "present", "president",
  "press", "pressure", "pretty", "prevent", "previous", "price", "pride",
  "primary", "prince", "print", "prison", "private", "prize", "probable",
  "problem", "process", "produce", "product", "profile", "profit",
  "program", "project", "promise", "prompt", "proof", "proper", "property",
  "prophet", "propose", "protect", "proud", "prove", "provide", "public",
  "pudding", "puff", "pull", "pulse", "pump", "punch", "puppet", "pure",
  "purple", "purpose", "pursue", "push", "put", "puzzle", "pyramid",
  "quality", "quantity", "quarrel", "quarter", "queen", "query", "quest",
  "question", "queue", "quick", "quiet", "quilt", "quit", "quite", "quota",
  "quote", "rabbit", "race", "rack", "radar", "radio", "rail", "rain",
  "raise", "rally", "ranch", "random", "range", "rank", "rapid", "rare",
  "rate", "rather", "raw", "ray", "reach", "react", "read", "ready",
  "real", "realm", "reason", "rebel", "recall", "receipt", "receive",
  "recent", "recipe", "record", "recover", "recruit", "recycle", "reduce",
  "reed", "refer", "reflect", "reform", "refuse", "region", "register",
  "regret", "regular", "reject", "relax", "release", "relevant", "rely",
  "remain", "remark", "remedy", "remind", "remote", "remove", "render",
  "renew", "rent", "repair", "repeat", "replace", "reply", "report",
  "represent", "request", "require", "rescue", "research", "reserve",
  "reset", "reside", "resist", "resolve", "resort", "resource", "respect",
  "respond", "rest", "result", "resume", "retail", "retain", "retire",
  "return", "reveal", "review", "revise", "reward", "rhythm", "ribbon",
  "rice", "rich", "ride", "ridge", "rifle", "right", "rigid", "rim",
  "ring", "rinse", "rip", "rise", "risk", "ritual", "rival", "river",
  "road", "roam", "roar", "roast", "rob", "robe", "robot", "rock", "rod",
  "rogue", "role", "roll", "roof", "room", "root", "rope", "rose",
  "rotate", "rough", "round", "route", "row", "royal", "rub", "rubber",
  "rude", "rug", "rugby", "ruin", "rule", "rumor", "run", "runway",
  "rural", "rush", "rust", "sack", "sacred", "sad", "saddle", "safe",
  "sail", "salad", "salary", "sale", "salmon", "salt", "sample", "sand",
  "satin", "sauce", "sausage", "save", "scale", "scan", "scare", "scarf",
  "scatter", "scene", "scent", "scheme", "school", "science", "scissors",
  "scold", "score", "scout", "scrape", "screen", "script", "scroll",
  "sculpture", "sea", "seal", "search", "season", "seat", "second",
  "secret", "section", "secure", "seed", "seek", "seem", "segment",
  "seize", "seldom", "select", "self", "sell", "semester", "send",
  "senior", "sense", "sentence", "separate", "series", "serious", "sermon",
  "servant", "serve", "session", "set", "settle", "seven", "several",
  "severe", "shade", "shadow", "shake", "shallow", "shape", "share",
  "shark", "sharp", "shatter", "shave", "she", "shear", "shed", "sheep",
  "sheet", "shelf", "shell", "shelter", "shield", "shift", "shine",
  "shirt", "shiver", "shock", "shoe", "shone", "shop", "shore", "short",
  "shoulder", "shout", "show", "shower", "shrimp", "shrine", "shut",
  "sick", "side", "sieve", "sigh", "sight", "sign", "signal", "silence",
  "silk", "silver", "similar", "simple", "since", "sincere", "single",
  "sink", "sip", "siren", "sister", "sit", "site", "situate", "size",
  "skate", "sketch", "ski", "skill", "skin", "skirt", "sky", "slab",
  "slam", "slap", "slave", "sleep", "sleeve", "slice", "slide", "slim",
  "slip", "slit", "slope", "slot", "slow", "slum", "small", "smart",
  "smell", "smile", "smoke", "smooth", "snake", "snap", "sniff", "snow",
  "soak", "soap", "soccer", "social", "sock", "soda", "soft", "soil",
  "solar", "soldier", "solid", "solution", "solve", "some", "son",
  "song", "soon", "sorrow", "sorry", "sort", "sound", "soup", "sour",
  "source", "south", "space", "spade", "span", "spare", "spark", "speak",
  "spear", "special", "speech", "speed", "spell", "spend", "sphere",
  "spice", "spider", "spike", "spin", "spirit", "split", "spoil", "spoke",
  "sponge", "sport", "spot", "spray", "spread", "spring", "sprout",
  "spruce", "square", "squeeze", "stab", "stable", "stack", "stadium",
  "staff", "stage", "stain", "stair", "stake", "stall", "stamp", "stand",
  "staple", "starch", "starve", "state", "station", "status", "statute",
  "stay", "steady", "steak", "steal", "steam", "steel", "steep", "steer",
  "stem", "step", "stereo", "stern", "stew", "stick", "stiff", "still",
  "stimulate", "sting", "stir", "stock", "stomach", "stone", "stool",
  "stop", "store", "storm", "story", "stove", "straight", "strain",
  "strange", "strap", "strategy", "straw", "stream", "street", "stretch",
  "strike", "string", "strip", "stroke", "strong", "studio", "study",
  "stuff", "stumble", "stun", "stupid", "sturdy", "style", "subject",
  "submit", "subtle", "suburb", "subway", "succeed", "such", "sudden",
  "suffer", "sugar", "suggest", "suit", "summer", "summit", "sunday",
  "sunset", "sunshine", "super", "superb", "supper", "supply", "support",
  "suppose", "sure", "surf", "surface", "surge", "surprise", "surround",
  "survey", "survive", "suspend", "swamp", "swan", "swarm", "sway",
  "sweat", "sweater", "sweep", "sweet", "swell", "swim", "swing",
  "switch", "sword", "symbol", "sympathy", "symptom", "system", "table",
  "tablet", "tackle", "tactic", "tail", "talent", "talk", "tall", "tank",
  "tape", "target", "task", "taste", "tattoo", "tavern", "taxi", "tea",
  "teach", "team", "tear", "tease", "technical", "technique", "technology",
  "teenager", "telephone", "telescope", "television", "temper",
  "temple", "tenant", "tend", "tender", "tennis", "tense", "tent",
  "term", "terrace", "terrain", "terrible", "territory", "terror",
  "test", "text", "texture", "than", "thank", "that", "theater", "theme",
  "then", "theory", "there", "thermal", "these", "thick", "thief",
  "thigh", "thin", "thing", "think", "third", "thirst", "this", "thorn",
  "thorough", "those", "though", "thought", "thread", "threat", "three",
  "thrive", "throat", "throne", "through", "throw", "thumb", "thunder",
  "ticket", "tide", "tidy", "tie", "tiger", "tight", "tile", "till",
  "timber", "time", "tin", "tiny", "tip", "tissue", "title", "toad",
  "toast", "tobacco", "today", "toe", "together", "toilet", "token",
  "tomato", "tomorrow", "tone", "tongue", "tonight", "too", "tool",
  "tooth", "top", "topic", "torch", "tornado", "torrent", "tortoise",
  "total", "touch", "tough", "tour", "tourist", "toward", "towel",
  "tower", "town", "toy", "trace", "track", "trade", "tradition",
  "traffic", "tragedy", "trail", "train", "trait", "tram", "transfer",
  "transform", "transit", "transport", "trap", "travel", "tray",
  "treasure", "treat", "treatment", "tree", "tremble", "trend", "trial",
  "tribe", "trick", "trigger", "trim", "trip", "triumph", "trolley",
  "troop", "trophy", "tropic", "trouble", "trousers", "trout", "truck",
  "true", "truly", "trumpet", "trunk", "trust", "truth", "try", "tube",
  "tug", "tulip", "tumble", "tunnel", "turkey", "turn", "turtle", "tv",
  "twelve", "twice", "twig", "twin", "twist", "two", "type", "typical",
  "tyre", "ugly", "ultimate", "umbrella", "unable", "uncle", "under",
  "undergo", "understand", "unfair", "unfit", "unfold", "uniform",
  "union", "unique", "unit", "unite", "unity", "universe", "unless",
  "unlike", "until", "unusual", "up", "update", "upgrade", "uphill",
  "upper", "upset", "upstairs", "urban", "urge", "usage", "use", "useful",
  "usual", "utensil", "utilize", "utterly", "vacant", "vacuum", "valid",
  "valley", "value", "valve", "van", "vanish", "vapor", "variable",
  "variety", "various", "vault", "vast", "vault", "vegetable", "vehicle",
  "veil", "velvet", "vendor", "venture", "venue", "verb", "verify",
  "verse", "version", "vertical", "very", "vessel", "veteran", "veto",
  "via", "viable", "vibrant", "vicious", "victory", "video", "view",
  "vigorous", "village", "vine", "vinegar", "violate", "violence",
  "violet", "violin", "virtue", "virus", "visa", "visible", "vision",
  "visit", "visual", "vital", "vivid", "vocal", "voice", "volcano",
  "volleyball", "volume", "voluntary", "vote", "voyage", "wage", "wagon",
  "waist", "wait", "wake", "walk", "wall", "wallet", "walnut", "want",
  "war", "warm", "warn", "wash", "waste", "watch", "water", "wave",
  "wax", "way", "weak", "wealth", "weapon", "wear", "weather", "weave",
  "web", "wedding", "wedge", "weed", "week", "weep", "weight", "weird",
  "welcome", "welfare", "well", "west", "wet", "whale", "wheat", "wheel",
  "when", "where", "whether", "while", "whisper", "whistle", "white",
  "whole", "wicked", "wide", "widow", "width", "wife", "wild", "will",
  "win", "wind", "window", "wine", "wing", "wink", "winter", "wipe",
  "wire", "wisdom", "wise", "wish", "wit", "with", "within", "without",
  "witness", "wizard", "wolf", "woman", "wonder", "wood", "wool", "word",
  "worry", "worse", "worship", "worth", "wound", "wrap", "wreck", "wrist",
  "write", "wrong", "yard", "yarn", "yawn", "year", "yeast", "yell",
  "yellow", "yes", "yesterday", "yet", "yield", "yoga", "you", "young",
  "your", "youth", "zebra", "zenith", "zigzag", "zone", "zoo",
];

function pickWords(count: number): string {
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    parts.push(WORDS[Math.floor(Math.random() * WORDS.length)]);
  }
  return parts.join(" ");
}

type BestMap = Record<string, { wpm: number }>;

function loadBest(): BestMap {
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    return raw ? (JSON.parse(raw) as BestMap) : {};
  } catch {
    return {};
  }
}

const PREVIEW_CHARS = 180;

export function TypingSpeedGame({
  game,
  variant,
  onResult,
  onNotice,
}: MiniGameProps) {
  const durationSec = (variant || game.defaultVariant) === "t60" ? 60 : 30;
  const [phase, setPhase] = useState<Phase>("idle");
  const [target, setTarget] = useState(() => pickWords(120));
  const [typed, setTyped] = useState("");
  const [remaining, setRemaining] = useState(durationSec);
  const [wpm, setWpm] = useState(0);
  const [accuracy, setAccuracy] = useState(100);
  const [best, setBest] = useState<BestMap>(() => loadBest());
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const phaseRef = useRef(phase);
  const typedRef = useRef(typed);
  const targetRef = useRef(target);
  const correctRef = useRef(0);
  const wrongRef = useRef(0);

  useEffect(() => {
    phaseRef.current = phase;
    typedRef.current = typed;
    targetRef.current = target;
  }, [phase, typed, target]);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const finish = useCallback(() => {
    stopTimer();
    const minutes = (Date.now() - startedAtRef.current) / 60000;
    const finalWpm = minutes > 0 ? Math.round(correctRef.current / 5 / minutes) : 0;
    const finalAccuracy =
      correctRef.current + wrongRef.current > 0
        ? Math.round(
            (correctRef.current * 100) / (correctRef.current + wrongRef.current),
          )
        : 100;
    setWpm(finalWpm);
    setAccuracy(finalAccuracy);
    setPhase("done");
    onResult({
      gameId: game.id,
      variant: variant || game.defaultVariant,
      mode: "solo",
      result: "complete",
      score: finalWpm,
      detail: `${durationSec} 秒 · ${finalWpm} WPM · 准确率 ${finalAccuracy}%`,
    });
    const key = variant || game.defaultVariant;
    const prev = loadBest()[key];
    if (!prev || finalWpm > prev.wpm) {
      const nextBest = { ...loadBest(), [key]: { wpm: finalWpm } };
      setBest(nextBest);
      try {
        window.localStorage.setItem(BEST_KEY, JSON.stringify(nextBest));
      } catch {
        /* 忽略存储失败 */
      }
    }
    onNotice(`打字测速完成：${finalWpm} WPM · 准确率 ${finalAccuracy}%，已记入战绩`);
  }, [durationSec, game.defaultVariant, game.id, onNotice, onResult, stopTimer, variant]);

  const begin = useCallback(() => {
    stopTimer();
    setTarget(pickWords(120));
    setTyped("");
    setWpm(0);
    setAccuracy(100);
    setRemaining(durationSec);
    correctRef.current = 0;
    wrongRef.current = 0;
    startedAtRef.current = Date.now();
    setPhase("playing");
    timerRef.current = window.setInterval(() => {
      setRemaining((prev) => {
        if (prev <= 1) {
          window.queueMicrotask(() => finish());
          return 0;
        }
        const minutes = (Date.now() - startedAtRef.current) / 60000;
        if (minutes > 0) {
          setWpm(Math.round(correctRef.current / 5 / minutes));
        }
        return prev - 1;
      });
    }, 1000);
  }, [durationSec, finish, stopTimer]);

  useEffect(() => stopTimer, [stopTimer]);

  const handleChange = useCallback(
    (value: string) => {
      if (phaseRef.current !== "playing") return;
      const t = targetRef.current;
      const prevTyped = typedRef.current;
      if (value.length > t.length) return;
      if (value.length > prevTyped.length) {
        const idx = value.length - 1;
        if (value[idx] === t[idx]) {
          correctRef.current += 1;
        } else {
          wrongRef.current += 1;
        }
        const minutes = (Date.now() - startedAtRef.current) / 60000;
        if (minutes > 0) {
          setWpm(Math.round(correctRef.current / 5 / minutes));
        }
        setAccuracy(
          correctRef.current + wrongRef.current > 0
            ? Math.round(
                (correctRef.current * 100) /
                  (correctRef.current + wrongRef.current),
              )
            : 100,
        );
      }
      setTyped(value);
      typedRef.current = value;
      if (value.length >= t.length) {
        // 提前打完全部词库，直接结算。
        finish();
      }
    },
    [finish],
  );

  const preview = useMemo(() => {
    // 只渲染光标附近一段，避免 DOM 过大。
    const start = Math.max(0, typed.length - 40);
    const end = Math.min(target.length, typed.length + PREVIEW_CHARS);
    const leading = target.slice(start, typed.length);
    const rest = target.slice(typed.length, end);
    return { start, leading, rest };
  }, [target, typed]);

  const bestEntry = best[variant || game.defaultVariant];

  return (
    <div className="pop-game" data-testid="typingspeed-game">
      <div className="ng-type-wrap">
        <div className="ng-type-stats">
          <span className="ng-type-stat">
            <b data-testid="typingspeed-wpm">{wpm}</b>
            <small>WPM</small>
          </span>
          <span className="ng-type-stat">
            <b>{accuracy}%</b>
            <small>准确率</small>
          </span>
          <span className="ng-type-stat">
            <b data-testid="typingspeed-remaining">{remaining}</b>
            <small>剩余秒数</small>
          </span>
        </div>

        {phase !== "idle" ? (
          <div className="ng-type-text" aria-label="要打的英文单词">
            <span className="ng-ch-todo">
              {preview.start > 0 ? "… " : ""}
            </span>
            {Array.from(preview.leading).map((ch, i) => {
              const idx = preview.start + i;
              const ok = typed[idx] === target[idx];
              return (
                <span key={idx} className={ok ? "ng-ch-ok" : "ng-ch-bad"}>
                  {ch}
                </span>
              );
            })}
            <span className="ng-ch-caret">
              {Array.from(preview.rest).map((ch, i) => {
                const idx = typed.length + i;
                return (
                  <span key={idx} className="ng-ch-todo">
                    {ch}
                  </span>
                );
              })}
            </span>
          </div>
        ) : null}

        {phase === "playing" ? (
          <input
            className="ng-type-input"
            value={typed}
            aria-label="在这里输入屏幕上的单词"
            placeholder="照着上面打，打完空格分隔…"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => handleChange(event.target.value)}
          />
        ) : null}

        {phase === "done" ? (
          <div className="pop-overlay" role="dialog" aria-modal="true" aria-label="测速完成">
            <div className="pop-overlay-card">
              <span className="pop-overlay-icon" aria-hidden="true">
                <Icon name="trophy" size={24} />
              </span>
              <b className="pop-overlay-title">时间到！</b>
              <div className="pop-overlay-grid">
                <span>
                  <small>速度</small>
                  <b>{wpm} WPM</b>
                </span>
                <span>
                  <small>准确率</small>
                  <b>{accuracy}%</b>
                </span>
                <span>
                  <small>本地最好</small>
                  <b>{bestEntry ? `${bestEntry.wpm} WPM` : `${wpm} WPM`}</b>
                </span>
              </div>
              <p className="pop-overlay-sub">
                WPM 按每 5 个正确字符折算成 1 个词来算，准确率按击键对错统计。
              </p>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={begin}
                >
                  再来一次
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {phase === "idle" ? (
          <div className="pop-overlay" role="dialog" aria-modal="true" aria-label="开始打字测速">
            <div className="pop-overlay-card pop-overlay-start">
              <span className="pop-overlay-icon" aria-hidden="true">
                <Icon name="pencil" size={24} />
              </span>
              <b className="pop-overlay-title">
                {durationSec} 秒打字测速
              </b>
              <p className="pop-overlay-sub">
                屏幕上会滚动一串常见英文单词，照着输入框打，打对了变亮、打错了变红。
                时间一到自动结算 WPM 和准确率。
              </p>
              <div className="pop-overlay-rules">
                <span>常见英文单词 · 不用背生词</span>
                <span>实时显示 WPM 和准确率</span>
              </div>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={begin}
                >
                  开始测速
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <p className="pop-foot">
        <Icon name="help" size={13} />
        <span>
          Monkeytype 式测速：速度越快、准确率越高越好，成绩按 WPM 记入排行榜。
        </span>
      </p>
    </div>
  );
}
