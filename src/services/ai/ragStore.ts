export interface RagChunk {
  id: string;
  title: string;
  keywords: string[];
  content: string;
  contentBn: string;
}

const KNOWLEDGE_BASE: RagChunk[] = [
  {
    id: "coverage-plans",
    title: "VoltOps Coverage Plans & Pricing",
    keywords: [
      "plan",
      "plans",
      "pricing",
      "price",
      "cost",
      "subscription",
      "plan a",
      "plan b",
      "plan c",
      "plan d",
      "8-hour",
      "24/7",
      "standard",
      "priority",
      "custom",
      "visit",
      "visits",
      "1200",
      "2500",
      "4000",
      "প্ল্যান",
      "মূল্য",
      "দাম",
      "সাবস্ক্রিপশন",
    ],
    content:
      "VoltOps offers 4 coverage plans:\n" +
      "- Plan A (8-Hour Daily Coverage): ৳1,200/month, 15 visits, defined daily operational window, no physical arrival SLA.\n" +
      "- Plan B (24/7 Standard): ৳2,500/month, 25 visits, 40-minute physical arrival SLA.\n" +
      "- Plan C (24/7 Priority): ৳4,000/month, 30 visits, 20-minute rapid physical arrival SLA (2x faster).\n" +
      "- Plan D (Custom Coverage): Bespoke shift schedules for enterprise complexes with negotiated terms (no fixed price or fixed SLA).",
    contentBn:
      "VoltOps-এ ৪টি কভারেজ প্ল্যান রয়েছে:\n" +
      "- Plan A (8-Hour Daily Coverage): ৳১,২০০/মাস, ১৫টি ভিজিট, নির্ধারিত দৈনিক সময়সূচি, কোনো ফিজিক্যাল অ্যারাইভাল SLA নেই।\n" +
      "- Plan B (24/7 Standard): ৳২,৫০০/মাস, ২৫টি ভিজিট, ৪০-মিনিট ফিজিক্যাল অ্যারাইভাল SLA।\n" +
      "- Plan C (24/7 Priority): ৳৪,০০০/মাস, ৩০টি ভিজিট, ২০-মিনিট র‍্যাপিড ফিজিক্যাল অ্যারাইভাল SLA।\n" +
      "- Plan D (Custom Coverage): এন্টারপ্রাইজ কমপ্লেক্সের জন্য কাস্টম শিফট ও আলোচনাসাপেক্ষ শর্তাবলি।",
  },
  {
    id: "arrival-sla",
    title: "Physical Arrival SLA Rules",
    keywords: [
      "sla",
      "arrival",
      "minute",
      "minutes",
      "20m",
      "40m",
      "20-minute",
      "40-minute",
      "response",
      "time",
      "পৌঁছানো",
      "সময়",
    ],
    content:
      "Physical Arrival SLA in VoltOps strictly means the physical arrival of a certified technician on site—not email acknowledgment or repair completion. " +
      "Plan B guarantees a 40-minute physical arrival SLA, Plan C guarantees a 20-minute rapid physical arrival SLA, Plan A has no physical arrival SLA, and Plan D is negotiated.",
    contentBn:
      "VoltOps-এ Physical Arrival SLA বলতে সার্টিফায়েড টেকনিশিয়ানের সরাসরি সাইটে পৌঁছানোকে বোঝায় (ইমেইল রিপ্লাই বা মেরামত শেষ হওয়া নয়)। " +
      "Plan B-তে ৪০ মিনিট এবং Plan C-তে ২০ মিনিট ফিজিক্যাল অ্যারাইভাল SLA রয়েছে।",
  },
  {
    id: "supported-trades",
    title: "7 Supported Service Categories (Trades)",
    keywords: [
      "trade",
      "trades",
      "service",
      "services",
      "category",
      "categories",
      "electrical",
      "hvac",
      "ac",
      "cctv",
      "security",
      "internet",
      "network",
      "it",
      "software",
      "plumbing",
      "facility",
      "সার্ভিস",
      "ইলেকট্রিক্যাল",
      "এসি",
    ],
    content:
      "VoltOps supports 7 canonical commercial service categories:\n" +
      "1. Electrical and power systems\n" +
      "2. AC, HVAC, and cooling\n" +
      "3. CCTV and security\n" +
      "4. Internet, networking, and hardware\n" +
      "5. IT and software support\n" +
      "6. Plumbing and water systems\n" +
      "7. Facility maintenance",
    contentBn:
      "VoltOps ৭টি স্ট্যান্ডার্ড কমার্শিয়াল সার্ভিস ক্যাটাগরি সাপোর্ট করে:\n" +
      "১. Electrical and power systems\n" +
      "২. AC, HVAC, and cooling\n" +
      "৩. CCTV and security\n" +
      "৪. Internet, networking, and hardware\n" +
      "৫. IT and software support\n" +
      "৬. Plumbing and water systems\n" +
      "৭. Facility maintenance",
  },
  {
    id: "coverage-hubs",
    title: "Service Hubs & Coverage Areas",
    keywords: [
      "hub",
      "hubs",
      "location",
      "area",
      "dhaka",
      "savar",
      "gazipur",
      "branch",
      "coverage",
      "ঢাকা",
      "সাভার",
      "গাজীপুর",
      "হাব",
    ],
    content:
      "VoltOps operates dedicated technician dispatch hubs across Dhaka, Savar, and Gazipur to support rapid on-site arrival for commercial facilities and industrial zones.",
    contentBn:
      "দ্রুত অন-সাইট সার্ভিসের জন্য VoltOps ঢাকা, সাভার এবং গাজীপুর হাবে ডেডিকেটেড টেকনিশিয়ান ডিসপ্যাচ পরিচালনা করে।",
  },
  {
    id: "breakdown-reporting",
    title: "How to Report a Breakdown",
    keywords: [
      "report",
      "breakdown",
      "request",
      "submit",
      "how to report",
      "work order",
      "dispatch",
      "emergency",
      "অভিযোগ",
      "রিপোর্ট",
      "রিকোয়েস্ট",
    ],
    content:
      "To report a facility breakdown:\n" +
      "1. Log in to the VoltOps Customer Portal and open 'New Service Request'.\n" +
      "2. Select the affected trade category, priority, and facility location.\n" +
      "3. Our Dispatcher validates your coverage/SLA and creates a Work Order.\n" +
      "4. A certified technician is matched and dispatched, with live progress (TRAVELLING -> ON_SITE -> COMPLETED) and on-site sign-off.",
    contentBn:
      "ব্রেকডাউন রিপোর্ট করতে:\n" +
      "১. VoltOps কাস্টমার পোর্টালে লগইন করে 'New Service Request' খুলুন।\n" +
      "২. সংশ্লিষ্ট সার্ভিস ক্যাটাগরি, প্রায়োরিটি ও লোকেশন নির্বাচন করুন।\n" +
      "৩. ডিসপ্যাচার আপনার কভারেজ/SLA যাচাই করে ওয়ার্ক অর্ডার তৈরি করবেন এবং সার্টিফায়েড টেকনিশিয়ান পাঠাবেন।",
  },
  {
    id: "billing-and-operations",
    title: "Billing, Payments, Passports, Leave & Reports",
    keywords: [
      "billing",
      "invoice",
      "payment",
      "payments",
      "bkash",
      "nagad",
      "rocket",
      "sslcommerz",
      "extra parts",
      "parts",
      "passport",
      "leave",
      "attachment",
      "pdf",
      "report",
      "reports",
      "পেমেন্ট",
      "বিকাশ",
      "নগদ",
      "রকেট",
      "বিল",
      "রিপোর্ট",
      "ছুটি",
    ],
    content:
      "VoltOps handles extra-parts billing and invoice payments via bKash, Nagad, Rocket, and SSLCommerz. " +
      "It also supports verified Technician Passports, leave requests with PDF/image attachments, and role-based operational reports across Customer, Technician, Dispatcher, and Admin portals.",
    contentBn:
      "VoltOps-এ অতিরিক্ত পার্টস বিলিং এবং ইনভয়েস পেমেন্ট bKash, Nagad, Rocket ও SSLCommerz-এর মাধ্যমে সম্পন্ন হয়। " +
      "এছাড়া টেকনিশিয়ান পাসপোর্ট, PDF/ইমেজ সংযুক্তিসহ ছুটির আবেদন এবং ভূমিকাভিত্তিক রিপোর্ট সুবিধা রয়েছে।",
  },
];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

const GREETING_PREFIX =
  "(?:hi|hello|hey|yo|sup|assalamu\\s*alaikum|assalamualaikum|salam|good\\s+(?:morning|afternoon|evening)|bhai|apu|হ্যালো|হাই|সালাম|আসসালামু\\s*আলাইকুম)";
const SMALL_TALK_PHRASE =
  "(?:(?:so\\s+)?(?:what'?s\\s+up|whats\\s+up|wassup|whassup)|how\\s+(?:are\\s+(?:you|u)|r\\s+u|is\\s+it\\s+going|'s\\s+it\\s+going|(?:are\\s+)?(?:you|u)\\s+doing|do\\s+you\\s+do)|hows\\s+it\\s+going|kemon\\s+(?:achen|acho|aso)|ki\\s+obostha|কেমন\\s+(?:আছেন|আছো|আছ)|ক[িী]\\s+অবস্থা)";

const CASUAL_GREETING_OR_SMALL_TALK_REGEX = new RegExp(
  `^(?:${GREETING_PREFIX}(?:\\s+there)?(?:[\\s,!.]*${SMALL_TALK_PHRASE})?|${SMALL_TALK_PHRASE})[\\s?!.,]*$`,
  "i"
);

export function isCasualGreetingOrSmallTalk(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  return CASUAL_GREETING_OR_SMALL_TALK_REGEX.test(trimmed);
}

const EXPLICIT_TRADE_REGEX =
  /\b(trade|trades|category|categories|electrical|hvac|cctv|plumbing|it|network|maintenance|service|services)\b|(?:ট্রেড|ক্যাটাগরি|সার্ভিস|ইলেকট্রিক্যাল|এসি|প্লাম্বিং|সিসিটিভি)/i;

export function retrieveRagChunks(query: string, topK = 3): RagChunk[] {
  if (isCasualGreetingOrSmallTalk(query)) return [];

  const tokens = tokenize(query);
  if (tokens.length === 0) return [];

  const normalizedQuery = query.toLowerCase();
  const paddedQuery = ` ${normalizedQuery.replace(/[^\p{L}\p{M}\p{N}\s/-]/gu, " ").replace(/\s+/g, " ").trim()} `;
  const queryTokenSet = new Set(tokens);
  const hasExplicitTradeKeyword = EXPLICIT_TRADE_REGEX.test(query);

  const scored = KNOWLEDGE_BASE.map((chunk) => {
    if (chunk.id === "supported-trades" && !hasExplicitTradeKeyword) {
      return { chunk, score: 0 };
    }

    let score = 0;
    const haystackTokens = new Set(tokenize(`${chunk.title} ${chunk.content} ${chunk.keywords.join(" ")}`));

    for (const kw of chunk.keywords) {
      const isCompound = kw.includes(" ") || kw.includes("-") || kw.includes("/");
      const matched = isCompound
        ? paddedQuery.includes(` ${kw} `)
        : queryTokenSet.has(kw);
      if (matched) {
        score += 4;
      }
    }
    for (const token of tokens) {
      if (haystackTokens.has(token)) {
        score += 1.5;
      }
    }
    return { chunk, score };
  });

  return scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((item) => item.chunk);
}
