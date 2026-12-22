export const BRAND = { first: "WhatsApp", second: "OnFire", full: "WhatsAppOnFire", group: "https://chat.whatsapp.com/E4SyGyasuY0JDFoKXkn3oy" };

export const NICHES = [
  "Agriculture", "Art & design", "Automobiles", "Beauty & lifestyle", "Business & tech", "Comedy & entertainment", "Education & careers", "Events & weddings",
  "Faith & inspiration", "Fashion & lifestyle", "Fashion & retail", "Finance & investment", "Food & lifestyle", "Food & wellness", "Gaming", "Health & fitness", "Jobs & opportunities",
  "Logistics & delivery", "Music & nightlife", "News & politics", "Parenting & family", "Phones & gadgets", "Real estate", "Relationships", "Sports", "Students & campus",
  "Tech & product demos", "Travel & hospitality", "General audience",
] as const;

export const FORMATS = [
  { id: "link", label: "Link only" },
  { id: "photo", label: "Link + Photo" },
  { id: "video", label: "Link + Video" },
] as const;
export type FormatId = (typeof FORMATS)[number]["id"];

export const DURATIONS = [
  { id: "45", label: "30–45 seconds" },
  { id: "60", label: "1 minute" },
  { id: "120", label: "2 minutes" },
] as const;
export type DurationId = (typeof DURATIONS)[number]["id"];

export const LEAD_TYPES = [
  { id: "file", label: "Numbers file" },
  { id: "link", label: "Numbers with valid link" },
] as const;
export type LeadTypeId = (typeof LEAD_TYPES)[number]["id"];
export const LEAD_INTERESTS = [
  "Fashion & beauty",
  "Food & wellness",
  "Business & tech",
  "Retail & services",
  "General interest",
] as const;

export const ROOMS = [
  { id: "general", name: "General", topic: "Meet the community and start a conversation." },
  { id: "business", name: "Business & brands", topic: "Share growth strategies and campaign ideas." },
  { id: "influencers", name: "WhatsApp Influencers", topic: "Connect with audience owners and discuss promotions." },
  { id: "creators", name: "UGC Creators", topic: "Discuss briefs, filming tips and creator opportunities." },
  { id: "help", name: "Help & support", topic: "Ask questions about the marketplace." },
] as const;
export type RoomId = (typeof ROOMS)[number]["id"];

export const STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta",
  "Ebonyi", "Edo", "Ekiti", "Enugu", "FCT Abuja", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi",
  "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto",
  "Taraba", "Yobe", "Zamfara",
];
/** Contact packages can also cover the whole country. */
export const LEAD_LOCATIONS = ["Nationwide", ...STATES];
