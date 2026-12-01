export type LegalSection = { title: string; body: string[] };
export type LegalDoc = {
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
};

export const LEGAL_UPDATED = "30 November 2026";
export const SUPPORT_EMAIL = "support@campusos.app";

export const TERMS: LegalDoc = {
  title: "Terms of Service",
  updated: LEGAL_UPDATED,
  intro:
    "These terms explain how you may use CampusOS: the student mobile app, the CampusOS Portal for businesses, lecturers and schools, and our website. By creating an account or using CampusOS you agree to them.",
  sections: [
    {
      title: "1. Who can use CampusOS",
      body: [
        "You must be at least 16 years old and able to agree to these terms.",
        "Students create their accounts only in the CampusOS mobile app. Businesses, housing agents, lecturers and school authorities create their accounts on the CampusOS Portal.",
        "Give accurate information, keep your password private and tell us straight away if you think someone else is using your account. One person per account.",
      ],
    },
    {
      title: "2. Student accounts",
      body: [
        "Choose the campus you actually attend. Housing, food and marketplace results are scoped to that campus.",
        "Student ID verification is optional but some features and badges need it. Never upload someone else's ID.",
        "Exam-prep students can use housing, the roommate finder, study tools, chat and community. Food and marketplace are only for enrolled students.",
      ],
    },
    {
      title: "3. Business, lecturer and school accounts",
      body: [
        "Businesses apply through the Portal and must be allowed to sell the product or rent out the property they list. We may ask for identity or ownership documents.",
        "Listings must be honest: real photos, the full price including agent, agreement, caution and service fees, and correct availability.",
        "Respond to students' inspection requests, orders and messages in good time. Do not ask students to pay before they have inspected a property.",
        "Lecturers and school authorities must only manage classes, departments and students they are responsible for.",
      ],
    },
    {
      title: "4. Housing, food and marketplace",
      body: [
        "CampusOS connects students with providers. Unless a payment is clearly made through CampusOS checkout, any deal is between you and the provider.",
        "Always inspect a property in person before paying. CampusOS badges such as \"provider checked\" are not a guarantee.",
        "Report suspicious listings from the listing page or through Help & support.",
        "Roommate posts must be about you and be honest. Meet in a safe, public place first and never pay anyone before you have seen the room. Posts expire, and we may close posts that break these rules.",
      ],
    },
    {
      title: "5. AI tutor and study tips",
      body: [
        "AI answers and the daily study tips can be wrong or incomplete. Use them to learn, not as official academic advice, and check them against your course materials.",
        "Past questions are supplied by a third-party provider (ALOC) and are for practice only. They can contain errors, so check important answers against official materials.",
        "Do not use CampusOS to cheat in tests or exams or to break your school's academic rules.",
      ],
    },
    {
      title: "6. Messages, groups and conduct",
      body: [
        "Do not harass, threaten, scam or spam anyone, post illegal or sexual content, share other people's private information, or try to break or scrape the platform.",
        "Group admins choose if a group is public or private, approve join requests and may limit it to certain levels. Admins are responsible for keeping their group within these rules.",
        "We may review reported content and remove it, limit features or suspend accounts that break these rules.",
      ],
    },
    {
      title: "7. SOS and emergency contacts",
      body: [
        "SOS is a way to alert people you trust. It is not an emergency service and we cannot promise an alert will arrive. In danger, call 112 or campus security first.",
        "Only add people who agree to be your emergency contact. They can accept or decline, and you can remove them at any time.",
        "Do not trigger SOS as a joke or to harass someone. Repeated false alarms may lead us to limit the feature on your account.",
      ],
    },
    {
      title: "8. Daily streak rewards",
      body: [
        "Students who check in each day earn ₦1 a day and ₦5 on day 7 of each streak week. Rewards are paid by CampusOS.",
        "Rewards sit in your streak balance. They are not cash and cannot be withdrawn or sent to anyone until you move them to your CampusOS wallet. You can move up to ₦50 a day.",
        "One account per person. We may cancel rewards earned through fake accounts, automation or other abuse.",
        "We may change, pause or end the streak programme or its amounts at any time. Money already moved to your wallet stays yours.",
      ],
    },
    {
      title: "9. Your content",
      body: [
        "You own what you post. You give CampusOS permission to store, display and share it inside the product so the feature you used can work.",
        "Make sure you have the right to post photos, documents and other content you upload.",
        "Only add books and PDFs to your Library that you have the right to use. Do not upload pirated or copyrighted material without permission.",
      ],
    },
    {
      title: "10. Maps and location",
      body: [
        "Maps and address search use OpenStreetMap data. Locations and distances are approximate.",
        "You can change the location you chose at any time in Settings.",
      ],
    },
    {
      title: "11. Fees",
      body: [
        "Core student features are free. Paid business plans and any paid student features are clearly labelled before you pay. Card payments are processed by Paystack.",
      ],
    },
    {
      title: "12. Suspension and closing your account",
      body: [
        "You can stop using CampusOS and ask us to delete your account at any time.",
        "We may suspend or close accounts that break these terms, put other users at risk or are required to be closed by law.",
      ],
    },
    {
      title: "13. Disclaimers and liability",
      body: [
        "CampusOS is provided \"as is\". We work to keep it available and accurate but cannot promise it will always be error-free.",
        "To the extent the law allows, CampusOS is not responsible for losses caused by deals between users, inaccurate listings or content posted by others.",
      ],
    },
    {
      title: "14. Changes",
      body: [
        "We may update these terms. If a change is important we will tell you in the app or by email before it takes effect.",
      ],
    },
    {
      title: "15. Law and contact",
      body: [
        "These terms are governed by the laws of the Federal Republic of Nigeria.",
        `Questions? Email ${SUPPORT_EMAIL} or use Help & support in the app.`,
      ],
    },
  ],
};

export const PRIVACY: LegalDoc = {
  title: "Privacy Policy",
  updated: LEGAL_UPDATED,
  intro:
    "This policy explains what personal data CampusOS collects, why, who we share it with and the choices you have. We follow the Nigeria Data Protection Act 2023.",
  sections: [
    {
      title: "1. Data we collect",
      body: [
        "Account: name, email, password (stored encrypted by our auth provider), phone if you add it.",
        "Profile and school: campus, department, level, profile photo and, if you verify, your student ID image.",
        "Location: the address you choose on the map and, only while you use location features and only if you allow it, your device's position.",
        "Safety: the emergency contacts you add (name, phone, relationship) and, only when you press SOS, your live location, battery level and the message you send.",
        "Activity: messages, groups you join, roommate posts, listings, inspection requests, orders, streak check-ins and rewards, study data (courses, timetable, grades, notes, saved study tips) and AI tutor conversations.",
        "Business and school accounts: business details, addresses and the verification documents you upload.",
        "Device: app version, device type, push notification token and basic usage events.",
      ],
    },
    {
      title: "2. How we use it",
      body: [
        "To run CampusOS: show your campus, connect you with housing, food and marketplace providers, deliver messages and notifications, and power study tools.",
        "To keep people safe: verify students and businesses, prevent fraud and review reports.",
        "To improve the product using aggregated usage data. We do not sell your personal data.",
      ],
    },
    {
      title: "3. Location",
      body: [
        "We use the location you choose to rank schools, housing and places near you.",
        "Your device position is only read when you tap \"use my location\" or open a map, and only with your permission. We save the address you confirm, not a continuous location history.",
        "Address searches are sent to Photon (OpenStreetMap search by Komoot) and map images are loaded from CARTO. They receive the search text and map area, not your name.",
        "SOS: your live location is shared only after you press SOS, only with your accepted emergency contacts, and only until you end the alert. CampusOS staff see SOS counts, not your location.",
        "You can change your location or turn off location permission at any time.",
      ],
    },
    {
      title: "4. AI features",
      body: [
        "When you use the AI tutor, your message and relevant study context are sent to our AI provider to generate a reply. Do not share passwords, ID numbers or bank details in chat.",
        "Daily study tips are written by AI for course areas, levels and exam subjects, not from your messages or personal data.",
      ],
    },
    {
      title: "5. Who we share data with",
      body: [
        "Other users, as needed: a business sees your name and messages when you contact it, request an inspection or place an order. Your school sees verification details you submit to it.",
        "Roommate posts are shown to students on your campus with your first name and the details and preferences you choose to share. A chat opens only when you both agree.",
        "Group admins see join requests, including your name and level. Other students can find public groups and see their name and member count.",
        "Service providers who run CampusOS for us: Supabase (database and private file storage), Cloudinary (hosting and resizing public photos and videos), Paystack (payments), LiveKit (calls), Expo (push notifications), our AI provider, and the map providers above.",
        "Authorities, when the law requires it.",
      ],
    },
    {
      title: "6. Security and retention",
      body: [
        "Data is encrypted in transit and access is restricted by account. ID photos, verification documents, class files and order evidence are kept in private storage.",
        "Files you upload to your study Library are stored privately and only you can open them. They are deleted when you delete them or your account.",
        "Public media (profile photos, posts, listing photos, room covers and photos attached to reports) is hosted by Cloudinary and can be opened by anyone who has the link.",
        "We keep your data while your account is active. When you delete your account we delete or anonymise it within 30 days, except records we must keep by law.",
      ],
    },
    {
      title: "7. Your rights",
      body: [
        "You can ask to access, correct, export or delete your data, object to some uses, and withdraw consent (for example marketing or location) at any time.",
        "You can also complain to the Nigeria Data Protection Commission.",
      ],
    },
    {
      title: "8. Children",
      body: [
        "CampusOS is for people aged 16 and over. If you believe a younger child has an account, contact us and we will remove it.",
      ],
    },
    {
      title: "9. Changes and contact",
      body: [
        "We will tell you about important changes in the app or by email.",
        `Privacy questions or requests: ${SUPPORT_EMAIL}.`,
      ],
    },
  ],
};
