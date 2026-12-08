/**
 * Terms of service and privacy policy, a full draft based on how MobPilot works (the static site's
 * apps/website/terms.html and privacy.html). Text in [square brackets] is a placeholder still to fill:
 * the company's legal name, registered address, contact emails, grievance officer and court city.
 * Have both reviewed by a lawyer before launch, then update `termsVersion` in apps/new_api.
 *
 * Inline marks: [placeholder], **bold**, `code` (rendered by components/rich-text.tsx).
 */
export type LegalBlock = string | { list: string[] };
export type LegalSection = { id: string; title: string; blocks: LegalBlock[] };
export type LegalDoc = { title: string; intro: string; updated: string; sections: LegalSection[] };

export const TERMS: LegalDoc = {
  title: "Terms of service",
  intro: "The rules for using MobPilot, written to be read. They apply to everyone who has a MobPilot account.",
  updated: "4 December 2026",
  sections: [
  {
    "id": "introduction",
    "title": "Introduction",
    "blocks": [
      "These terms of service (the “terms”) govern your use of MobPilot: the website, MobPilot Cloud, the MobPilot desktop app and the web portal (together, the “service”).",
      "By creating an account or using the service, you agree to these terms. If you use MobPilot for a company or other organization, you agree to them on its behalf and confirm that you are allowed to do so. If you do not agree, do not use the service."
    ]
  },
  {
    "id": "who-we-are",
    "title": "Who we are",
    "blocks": [
      "MobPilot is operated by [Company legal name], [Registered address] (“MobPilot”, “we”, “us”). You can reach us about these terms at [Legal contact email]."
    ]
  },
  {
    "id": "the-service",
    "title": "The service",
    "blocks": [
      "MobPilot is an AI QA agent. It reads your requirements, writes test cases and repeatable scripts, runs tests on your app on the phones, emulators and browsers you connect, and reports bugs with screenshots and video. Results can be shared with your team, and bugs can be sent to tools such as Jira and ClickUp.",
      "Some features are in beta. We say so where it applies, and beta features may change or be removed."
    ]
  },
  {
    "id": "accounts",
    "title": "Accounts and organizations",
    "blocks": [
      {
        "list": [
          "You must be at least 18 years old and give accurate details when you sign up, including a work email address you control.",
          "Keep your password safe and do not share your account. You are responsible for activity under your account. Tell us at once if you think it has been used without permission.",
          "An organization is the workspace your team shares. Its owner and admins decide who joins and what role each person has (for example owner, admin, QA lead, QA tester, viewer or client). The organization controls the content its members add.",
          "Sign-in is paused for 15 minutes after repeated failed attempts, to protect your account. You can reset your password instead."
        ]
      }
    ]
  },
  {
    "id": "trial-and-plans",
    "title": "Free trial, plans and payment",
    "blocks": [
      "A new organization starts with a 14-day free trial. The trial has the user, project and AI usage limits shown when you sign up or on our pricing page. When the trial ends, the organization keeps its data but stays read-only until a paid plan starts.",
      "Paid plans are billed in advance, monthly or yearly, at the prices shown when you subscribe, plus any taxes that apply (such as GST). Payments are handled by our payment providers. We will tell you before a price change applies to you, and you can cancel before it does. Details of billing, renewals and refunds are given at checkout and in your order."
    ]
  },
  {
    "id": "your-content",
    "title": "Your content",
    "blocks": [
      "Your content is everything you or your organization add to MobPilot: requirements and other documents, app builds, test cases, scripts, test results, logs, screenshots, videos and bug reports. You own your content.",
      "You give us permission to host, copy, process and display your content only as needed to run the service for you, keep it secure and support you. You confirm that you have the right to upload your content and to test the apps and systems it relates to."
    ]
  },
  {
    "id": "ai-features",
    "title": "AI features",
    "blocks": [
      "MobPilot uses AI to read your documents and to write test cases, scripts and bug reports. AI output can be wrong or incomplete. Review it before you rely on it: you remain responsible for your test plans, releases and decisions.",
      "To produce AI output, the relevant content is sent to our AI provider through our AI gateway. We do not use your content to train AI models. Our Privacy policy explains this in more detail."
    ]
  },
  {
    "id": "acceptable-use",
    "title": "Acceptable use",
    "blocks": [
      "You agree not to:",
      {
        "list": [
          "test apps, websites or systems that you do not own or have permission to test, including load or security testing of third parties;",
          "upload content that is unlawful, that you have no right to share, or that contains malware;",
          "use the service to harm others, break the law or breach anyone's rights;",
          "try to get around usage limits, access other organizations' data, or disrupt or probe the service without our written permission;",
          "copy, resell or reverse engineer the service, except where the law allows it."
        ]
      }
    ]
  },
  {
    "id": "desktop-app",
    "title": "The desktop app and your devices",
    "blocks": [
      "The MobPilot desktop app runs on your computer and controls the phones, emulators and browsers you connect. Tests can install apps, change settings and create data on those devices, so use test devices and test accounts where you can. You are responsible for the devices you connect and for the data on them.",
      "We grant you a personal, non-exclusive, non-transferable licence to use the desktop app with the service while your account is active."
    ]
  },
  {
    "id": "third-party-services",
    "title": "Third-party services",
    "blocks": [
      "When you connect another service, such as Jira or ClickUp, its own terms apply to your use of it, and you allow MobPilot to exchange data with it on your behalf. We are not responsible for services we do not run."
    ]
  },
  {
    "id": "privacy",
    "title": "Privacy",
    "blocks": [
      "Our Privacy policy explains what personal data we collect and how we use it. It forms part of these terms."
    ]
  },
  {
    "id": "changes-to-the-service",
    "title": "Changes to the service",
    "blocks": [
      "We keep improving MobPilot, so features may change. If we remove something important you are paying for, we will tell you in advance where we reasonably can. The service may sometimes be unavailable for maintenance or for reasons outside our control."
    ]
  },
  {
    "id": "termination",
    "title": "Suspension and termination",
    "blocks": [
      "You can stop using the service at any time, and an organization owner can delete the organization. We may suspend or close an account or organization that breaks these terms, does not pay, or puts the service or other users at risk. Where we can, we will warn you first and give you a chance to fix the problem.",
      "When an account or organization is closed, you can ask to export your content first. After that, we delete it as described in our Privacy policy."
    ]
  },
  {
    "id": "disclaimers",
    "title": "Disclaimers",
    "blocks": [
      "We work to make MobPilot reliable and useful, but we provide the service “as is”. To the extent the law allows, we do not promise that it will find every bug, be free of errors or be available without interruption."
    ]
  },
  {
    "id": "liability",
    "title": "Limitation of liability",
    "blocks": [
      "To the extent the law allows, neither you nor we are liable for indirect or consequential losses, such as lost profits, revenue or data. Each party's total liability under these terms is limited to the amount you paid for the service in the 12 months before the claim. These limits do not apply where the law does not allow them, such as for fraud."
    ]
  },
  {
    "id": "indemnity",
    "title": "Indemnity",
    "blocks": [
      "You will defend and compensate us against claims that arise from your content or from your use of the service in breach of these terms or the law."
    ]
  },
  {
    "id": "governing-law",
    "title": "Governing law and disputes",
    "blocks": [
      "These terms are governed by the laws of India. The courts of [City], India have jurisdiction over any dispute, unless the law of your country gives you the right to bring a claim where you live. Before going to court, contact us so we can try to resolve the issue."
    ]
  },
  {
    "id": "changes-to-these-terms",
    "title": "Changes to these terms",
    "blocks": [
      "We may update these terms. If a change is significant, we will tell you by email or in the service before it takes effect. The date at the top of this page shows the latest version. If you keep using MobPilot after a change takes effect, the updated terms apply."
    ]
  },
  {
    "id": "contact",
    "title": "Contact",
    "blocks": [
      "Questions about these terms: [Legal contact email], or write to [Company legal name], [Registered address]."
    ]
  }
],
};

export const PRIVACY: LegalDoc = {
  title: "Privacy policy",
  intro: "What personal data MobPilot collects, why we collect it, and the choices you have.",
  updated: "4 December 2026",
  sections: [
  {
    "id": "introduction",
    "title": "Introduction",
    "blocks": [
      "This privacy policy explains what personal data MobPilot collects, why, and the choices you have. It covers the MobPilot website, MobPilot Cloud, the desktop app and the web portal (together, the “service”)."
    ]
  },
  {
    "id": "who-is-responsible",
    "title": "Who is responsible",
    "blocks": [
      "[Company legal name], [Registered address] (“MobPilot”, “we”) is responsible for the personal data in your account and on our website: we are its controller under the GDPR and its data fiduciary under India's Digital Personal Data Protection Act, 2023.",
      "For the content an organization adds to MobPilot, we process personal data on that organization's behalf and follow its instructions. If your organization added you, ask its admins about that data first."
    ]
  },
  {
    "id": "data-we-collect",
    "title": "Data we collect",
    "blocks": [
      {
        "list": [
          "**Account details:** your first and last name, work email address and password. We store only a secure hash of your password (bcrypt), never the password itself. We also record when you verified your email and which version of the terms you accepted.",
          "**Organization details:** the organization's name, logo and time zone, its members and their roles, and its plan.",
          "**Content you add:** requirements and other documents, app builds, test cases, scripts, test results, logs, screenshots, videos and bug reports. Screenshots and videos can show whatever was on the tested app's screen, so use test accounts and test data where you can.",
          "**Security and technical data:** sign-in events, your IP address, browser and device type, and session details. We use them to keep accounts secure, for example to pause sign-in after repeated failed attempts.",
          "**Messages:** the emails we send you, such as email verification and password reset, and anything you send to us.",
          "**Payment details:** handled by our payment providers. We receive the billing contact, plan and payment status, not your full card number."
        ]
      }
    ]
  },
  {
    "id": "how-we-use-it",
    "title": "How we use it",
    "blocks": [
      {
        "list": [
          "to create and run your account and organization, and to provide the service;",
          "to keep the service and your account secure, and to prevent abuse;",
          "to send service emails, such as email verification, password reset and important changes;",
          "to bill paid plans and keep the records the law requires;",
          "to answer support requests;",
          "to understand how the service is used, in aggregate, so we can improve it."
        ]
      },
      "We do not sell your personal data, and we do not use it for advertising."
    ]
  },
  {
    "id": "legal-bases",
    "title": "Legal bases",
    "blocks": [
      "Under the GDPR we rely on: the contract with you or your organization, to provide the service; our legitimate interests, to keep it secure and improve it; legal obligations, for example tax records; and your consent where we ask for it. Under India's DPDP Act we process personal data with your consent, given when you sign up, or for other legitimate uses the Act allows. You can withdraw consent at any time; this does not affect processing that already took place."
    ]
  },
  {
    "id": "ai-processing",
    "title": "AI processing",
    "blocks": [
      "When MobPilot writes test cases, scripts or bug reports, the relevant content is sent to our AI provider through our AI gateway, and we track AI usage for each organization to apply plan limits. Our AI provider processes this content under commercial terms on our behalf. Neither we nor our AI provider use your content to train AI models."
    ]
  },
  {
    "id": "cookies",
    "title": "Cookies",
    "blocks": [
      "The website uses one essential cookie, `mp_rt`, which keeps you signed in. It is httpOnly, so scripts on the page cannot read it, and it is sent only to our sign-in service. We do not use advertising or analytics cookies.",
      "The website loads the Manrope font from Google Fonts, so Google receives your IP address when a page loads."
    ]
  },
  {
    "id": "sharing",
    "title": "Who we share it with",
    "blocks": [
      {
        "list": [
          "**Service providers** that run parts of MobPilot for us: cloud hosting, email delivery, payment processing and our AI provider. They may use the data only to provide their service to us.",
          "**Tools you connect,** such as Jira or ClickUp, receive the bug reports and other data you choose to send them.",
          "**Your organization:** its admins can see its members and the content they add.",
          "**Authorities,** when the law requires it, or to protect the rights and safety of users and the public.",
          "**A buyer or successor,** if MobPilot is merged or sold, under the same protections as this policy."
        ]
      }
    ]
  },
  {
    "id": "transfers",
    "title": "International transfers",
    "blocks": [
      "Our providers may process data outside your country. When personal data from the European Economic Area or the United Kingdom leaves it, we use safeguards such as the European Commission's standard contractual clauses."
    ]
  },
  {
    "id": "retention",
    "title": "How long we keep it",
    "blocks": [
      "We keep account and organization data while the account or organization is active. Email verification links expire after 24 hours and password reset links after 60 minutes.",
      "When an account or organization is deleted, we delete its data from our live systems, except records the law requires us to keep, such as invoices. Copies in backups are deleted when those backups expire. Security logs are kept only as long as needed to protect the service."
    ]
  },
  {
    "id": "security",
    "title": "Security",
    "blocks": [
      "We protect your data with measures that include hashed passwords, rate limits and temporary sign-in locks against password guessing, sessions kept in httpOnly cookies, and data kept separate for each organization. No system is completely secure. If a breach affects your personal data, we will tell you and the authorities as the law requires."
    ]
  },
  {
    "id": "your-rights",
    "title": "Your rights",
    "blocks": [
      "Depending on where you live, you can ask to:",
      {
        "list": [
          "see the personal data we hold about you, and get a copy;",
          "correct or complete it;",
          "delete it;",
          "move it to another service;",
          "object to or restrict some processing;",
          "withdraw your consent;",
          "nominate someone to act for you, under India's DPDP Act."
        ]
      },
      "Write to [Privacy contact email]. We answer within 30 days. If you are not satisfied, you can contact our grievance officer (below) or your data protection authority."
    ]
  },
  {
    "id": "children",
    "title": "Children",
    "blocks": [
      "MobPilot is for work use and is not meant for anyone under 18. We do not knowingly collect children's personal data. If you think a child has given us personal data, contact us and we will delete it."
    ]
  },
  {
    "id": "changes",
    "title": "Changes to this policy",
    "blocks": [
      "We may update this policy. If a change is significant, we will tell you by email or in the service before it takes effect. The date at the top of this page shows the latest version."
    ]
  },
  {
    "id": "contact",
    "title": "Contact and grievance officer",
    "blocks": [
      "Privacy questions and requests: [Privacy contact email].",
      "Grievance officer: [Grievance officer name], [Company legal name], [Registered address], [Privacy contact email]."
    ]
  }
],
};
