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
    title: "VoltOps Hybrid Pricing Plans",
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
      "pay-as-you-go",
      "payg",
      "on-demand",
      "office care",
      "amc",
      "24/7",
      "priority",
      "enterprise",
      "custom",
      "visit",
      "visits",
      "preventive",
      "checkup",
      "discount",
      "350",
      "3500",
      "3675",
      "8000",
      "8400",
      "once a month",
      "1 repair",
      "occasional",
      "প্ল্যান",
      "মূল্য",
      "দাম",
      "সাবস্ক্রিপশন",
      "পে-অ্যাজ-ইউ-গো",
      "অফিস কেয়ার",
      "ভিজিট",
      "প্রিভেন্টিভ",
      "ইমার্জেন্সি",
      "মাসে একবার",
    ],
    content:
      "VoltOps offers 4 Hybrid Pricing plans covering all 7 commercial trades:\n" +
      "- Plan A — Pay-As-You-Go (On-Demand): ৳0/month (no monthly commitment), ৳350 fixed inspection/visit fee + Standard Flat-Rate task price + extra parts, 08:00–17:00 scheduling. If your office only needs 1 repair a month, you do NOT need a monthly subscription—choose Pay-As-You-Go at ৳0/month.\n" +
      "- Plan B — Office Care (Monthly AMC): ৳3,500/month (+5% VAT = ৳3,675/month), 08:00–17:00 window, 1 Preventive Checkup/month, 4 standard service visits/cycle, and 10% discount on Flat-Rate Price Book tasks.\n" +
      "- Plan C — 24/7 Priority SLA: ৳8,000/month (+5% VAT = ৳8,400/month), 30–40 min emergency arrival SLA (40-minute max), 2 Preventive Checkups/month, 8 service visits/cycle, 24/7 emergency priority.\n" +
      "- Plan D — Enterprise Custom: Custom quote, custom SLA, tailored preventive schedule & visit allowance, and multi-facility scaling.",
    contentBn:
      "VoltOps-এ সব ৭টি কমার্শিয়াল ট্রেডের জন্য ৪টি হাইব্রিড প্রাইসিং প্ল্যান রয়েছে:\n" +
      "- Plan A — Pay-As-You-Go (অন-ডিমান্ড): ৳০/মাস (কোনো মাসিক চার্জ নেই), ৳৩৫০ ফিক্সড ইন্সপেকশন/ভিজিট ফি + স্ট্যান্ডার্ড ফ্ল্যাট-রেট টাস্ক মূল্য + অতিরিক্ত পার্টস, ০৮:০০–১৭:০০ শিডিউলিং। আপনার অফিসে মাসে মাত্র ১টি মেরামত লাগলে মাসিক সাবস্ক্রিপশন নেওয়ার প্রয়োজন নেই—৳০/মাসে Pay-As-You-Go বেছে নিন।\n" +
      "- Plan B — Office Care (মাসিক AMC): ৳৩,৫০০/মাস (+৫% ভ্যাট = ৳৩,৬৭৫), ০৮:০০–১৭:০০ উইন্ডো, মাসে ১টি প্রিভেন্টিভ চেকআপ, প্রতি সাইকেলে ৪টি স্ট্যান্ডার্ড সার্ভিস ভিজিট এবং ফ্ল্যাট-রেট টাস্কে ১০% ছাড়।\n" +
      "- Plan C — 24/7 Priority SLA: ৳৮,০০০/মাস (+৫% ভ্যাট = ৳৮,৪০০), ৩০–৪০ মিনিট ইমার্জেন্সি অ্যারাইভাল SLA (সর্বোচ্চ ৪০ মিনিট), মাসে ২টি প্রিভেন্টিভ চেকআপ, প্রতি সাইকেলে ৮টি ভিজিট, ২৪/৭ ইমার্জেন্সি প্রায়োরিটি।\n" +
      "- Plan D — Enterprise Custom: কাস্টম কোট, কাস্টম SLA, কাস্টমাইজড প্রিভেন্টিভ শিডিউল ও মাল্টি-ফ্যাসিলিটি সাপোর্ট।",
  },
  {
    id: "fair-billing-policy",
    title: "Fair Billing Policy & Flat-Rate Price Book",
    keywords: [
      "fair billing",
      "flat-rate",
      "flat rate",
      "price book",
      "pricebook",
      "10 min",
      "10 minutes",
      "2 hours",
      "hourly",
      "labor",
      "inspection",
      "350",
      "capped quote",
      "quote",
      "complex",
      "rework",
      "warranty",
      "7-day",
      "7 day",
      "guarantee",
      "once a month",
      "1 repair",
      "no monthly",
      "ফেয়ার বিলিং",
      "ফ্ল্যাট রেট",
      "প্রাইস বুক",
      "ইন্সপেকশন",
      "কোটেশন",
      "রিওয়ার্ক",
      "ওয়ারেন্টি",
      "৭ দিন",
      "ঘণ্টা",
      "মাসে একবার",
    ],
    content:
      "VoltOps follows a 3-pillar Fair Billing Policy so customers never overpay for labor time:\n" +
      "1. Standard Repairs — Flat-Rate Price Book: Fixed BDT price per standard task regardless of whether the repair takes 10 minutes or 2 hours (Office Care PLAN_B members get 10% off).\n" +
      "2. Complex Jobs — ৳350 Inspection + Upfront Capped Quote: Non-standard faults start with a ৳350 fixed inspection fee and an upfront capped quote approved before work begins.\n" +
      "3. Quality Guarantee — 7-Day Free Rework: Same-issue rework within 7 days is free of labor charge.\n" +
      "Offices that only need 1 repair a month do NOT need a monthly plan—use Pay-As-You-Go (PLAN_A, ৳0/mo) and pay only ৳350 inspection + the fixed flat-rate task price + extra parts.",
    contentBn:
      "VoltOps ৩টি স্তম্ভের ফেয়ার বিলিং পলিসি অনুসরণ করে যাতে গ্রাহককে অযথা ঘণ্টার হিসাবে বাড়তি চার্জ দিতে না হয়:\n" +
      "১. স্ট্যান্ডার্ড মেরামত — ফ্ল্যাট-রেট প্রাইস বুক: কাজটি ১০ মিনিট লাগুক বা ২ ঘণ্টা, প্রতিটি স্ট্যান্ডার্ড টাস্কের জন্য নির্ধারিত ফিক্সড মূল্য (Office Care PLAN_B গ্রাহকদের জন্য ১০% ছাড়)।\n" +
      "২. জটিল কাজ — ৳৩৫০ ইন্সপেকশন + অগ্রিম ক্যাপড কোটেশন: জটিল সমস্যার ক্ষেত্রে ৳৩৫০ ইন্সপেকশন ফি-র পর কাজ শুরুর আগেই সর্বোচ্চ সীমাবদ্ধ (capped) কোটেশন অনুমোদন নেওয়া হয়।\n" +
      "৩. কোয়ালিটি গ্যারান্টি — ৭ দিনের ফ্রি রিওয়ার্ক: কাজ শেষের ৭ দিনের মধ্যে একই সমস্যা পুনরায় দেখা দিলে লেবার চার্জ ছাড়াই ফ্রি রিওয়ার্ক দেওয়া হয়।\n" +
      "যে অফিসে মাসে মাত্র ১টি মেরামত লাগে, তাদের মাসিক প্ল্যান নেওয়ার দরকার নেই—৳০/মাসে Pay-As-You-Go (PLAN_A) ব্যবহার করে শুধু ৳৩৫০ ইন্সপেকশন + ফ্ল্যাট-রেট টাস্ক মূল্য + অতিরিক্ত পার্টস পরিশোধ করলেই হবে।",
  },
  {
    id: "arrival-sla",
    title: "Physical Arrival SLA Rules",
    keywords: [
      "sla",
      "arrival",
      "minute",
      "minutes",
      "30-40",
      "40m",
      "40-minute",
      "30-minute",
      "emergency",
      "response",
      "time",
      "পৌঁছানো",
      "সময়",
    ],
    content:
      "Physical Arrival SLA in VoltOps strictly means the physical arrival of a certified technician on site—not email acknowledgment or repair completion. " +
      "Plan C (24/7 Priority SLA) guarantees a 30–40 minute emergency physical arrival SLA (40-minute ceiling). " +
      "Plan A (Pay-As-You-Go) and Plan B (Office Care AMC) operate on scheduled 08:00–17:00 windows without an emergency arrival timer, and Plan D (Enterprise Custom) uses a custom negotiated SLA.",
    contentBn:
      "VoltOps-এ Physical Arrival SLA বলতে সার্টিফায়েড টেকনিশিয়ানের সরাসরি সাইটে পৌঁছানোকে বোঝায় (ইমেইল রিপ্লাই বা মেরামত শেষ হওয়া নয়)। " +
      "Plan C (24/7 Priority SLA)-তে ৩০–৪০ মিনিটের (সর্বোচ্চ ৪০ মিনিট) ইমার্জেন্সি ফিজিক্যাল অ্যারাইভাল SLA রয়েছে। Plan A ও Plan B ০৮:০০–১৭:০০ নির্ধারিত সময়ে সার্ভিস দেয় এবং Plan D-তে কাস্টম SLA নির্ধারিত হয়।",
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

const QUERY_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "are",
  "but",
  "not",
  "you",
  "all",
  "can",
  "her",
  "was",
  "one",
  "our",
  "out",
  "day",
  "get",
  "has",
  "him",
  "his",
  "how",
  "its",
  "may",
  "new",
  "now",
  "old",
  "see",
  "two",
  "way",
  "who",
  "why",
  "did",
  "let",
  "put",
  "say",
  "she",
  "too",
  "use",
  "that",
  "this",
  "with",
  "have",
  "from",
  "they",
  "will",
  "what",
  "when",
  "make",
  "like",
  "just",
  "know",
  "take",
  "into",
  "year",
  "your",
  "good",
  "some",
  "them",
  "than",
  "then",
  "look",
  "only",
  "come",
  "over",
  "also",
  "back",
  "after",
  "work",
  "well",
  "even",
  "want",
  "give",
  "most",
  "about",
  "tell",
  "more",
  "does",
  "need",
  "there",
  "their",
  "which",
  "would",
  "could",
  "should",
  "where",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !QUERY_STOPWORDS.has(t));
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
    const haystackTokens = new Set(
      tokenize(`${chunk.title} ${chunk.content} ${chunk.contentBn} ${chunk.keywords.join(" ")}`)
    );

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
