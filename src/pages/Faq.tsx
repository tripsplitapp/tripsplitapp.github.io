import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, Search } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { usePageMeta } from "./tools/shared";

interface Q { q: string; a: ReactNode; text: string }
interface Section { title: string; items: Q[] }

// `text` is the plain-language answer used for search engines; `a` is what people see on the page.
const SECTIONS: Section[] = [
  {
    title: "Getting started",
    items: [
      { q: "Is TripSplit free?", text: "Yes. Trips, expenses, joining, balances and shared dashboards are free with unlimited trips and members.",
        a: <>Yes. Trips, expenses, joining, balances and shared dashboards are free, with unlimited trips and members. See <Link to="/pricing">Plans</Link> for the extras.</> },
      { q: "Do I need to make an account?", text: "No. You can create or join a trip straight away. Add an email later in Settings to keep your trips on every device.",
        a: <>No. You can create or join a trip straight away. Add an email later in <Link to="/settings">Settings</Link> to keep your trips on every device.</> },
      { q: "How do my friends join a trip?", text: "Each trip has a 4-letter code. Friends enter it on the Join Trip page, or you can send a single-use invite link or QR code. By default the organizer approves each person who asks to join.",
        a: <>Each trip has a 4-letter code. Friends enter it on the <Link to="/join">Join Trip</Link> page, or you can send a single-use invite link or QR code. By default the organizer approves each person who asks to join.</> },
      { q: "Can I put TripSplit on my phone's home screen?", text: "Yes. TripSplit can be installed like an app. Use the Install app link at the bottom of any page, or Add to Home Screen from your browser's share menu.",
        a: <>Yes. TripSplit can be installed like an app. Use the <b>Install app</b> link at the bottom of any page, or <b>Add to Home Screen</b> from your browser's share menu.</> },
    ],
  },
  {
    title: "Splitting expenses",
    items: [
      { q: "What ways can we split an expense?", text: "Equally, by exact amounts, by percentage, or by nights stayed so people who arrive late pay less. An expense can also have more than one payer.",
        a: <>Equally, by exact amounts, by percentage, or by nights stayed so people who arrive late pay less. An expense can also have more than one payer.</> },
      { q: "Can everyone pick what they had from a receipt?", text: "Yes. Scan or add a receipt's items and each person taps what they had. Tax and tip are shared out to match.",
        a: <>Yes. Scan or add a receipt's items and each person taps what they had. Tax and tip are shared out to match.</> },
      { q: "Does it work with other currencies?", text: "Yes. Each trip has a main currency and you can log expenses in more than 30 currencies, converted with European Central Bank rates.",
        a: <>Yes. Each trip has a main currency and you can log expenses in more than 30 currencies, converted with European Central Bank rates.</> },
      { q: "Can we use a group pot or kitty?", text: "Yes. An organizer starts a group pot on the Payments page. Everyone chips in, and shared costs are paid from the pot by picking Group pot under Who paid. Whatever is left is paid back at the end.",
        a: <>Yes. An organizer starts a group pot on the <b>Payments</b> page. Everyone chips in, and shared costs are paid from the pot by picking <b>Group pot</b> under "Who paid?". Whatever is left is paid back at the end.</> },
      { q: "Can an expense repeat, like rent or bills?", text: "Yes. When you add an expense, set Repeat to every week or every month. TripSplit adds it again with the same split until you stop it on the Expenses page. Handy for roommates.",
        a: <>Yes. When you add an expense, set <b>Repeat</b> to every week or every month. TripSplit adds it again with the same split until you stop it on the Expenses page. Handy for roommates.</> },
      { q: "Does it work with no signal?", text: "Yes. Trips you've opened before are saved on your device. Expenses you add offline wait on your phone and upload automatically once you're back online.",
        a: <>Yes. Trips you've opened before are saved on your device. Expenses you add offline wait on your phone and upload automatically once you're back online.</> },
      { q: "Will it warn us before we go over budget?", text: "Yes. Once an organizer sets a budget, everyone sees a warning when the group reaches 90% of it, and again if it goes over.",
        a: <>Yes. Once an organizer sets a budget, everyone sees a warning when the group reaches 90% of it, and again if it goes over.</> },
      { q: "How does TripSplit work out who owes whom?", text: "It adds up what each person paid and what they owe, to the cent, then finds the fewest payments that settle everyone up.",
        a: <>It adds up what each person paid and what they owe, to the cent, then finds the fewest payments that settle everyone up.</> },
      { q: "I just need to split one dinner bill.", text: "Use the free bill split calculator. It splits evenly or by what each person ordered, with tax and tip, and needs no account.",
        a: <>Use the free <Link to="/split-calculator">bill split calculator</Link>. It splits evenly or by what each person ordered, with tax and tip, and needs no account. To plan a budget before a trip, try the <Link to="/trip-cost-calculator">trip cost calculator</Link>.</> },
    ],
  },
  {
    title: "Paying each other back",
    items: [
      { q: "Does TripSplit send or hold money?", text: "No. TripSplit is a record of who owes whom. You pay each other with Venmo, Cash App, PayPal, Zelle, cash or however you like.",
        a: <>No. TripSplit is a record of who owes whom. You pay each other with Venmo, Cash App, PayPal, Zelle, cash or however you like.</> },
      { q: "How do the Venmo, Cash App, PayPal and Zelle buttons work?", text: "Each person adds their username on a trip's Payments page. When you pay them, the button opens the app with their name and the amount filled in. For Zelle it copies their email or phone number so you can send from your bank app.",
        a: <>Each person adds their username on a trip's <b>Payments</b> page. When you pay them, the button opens the app with their name and the amount filled in. For Zelle it copies their email or phone number so you can send from your bank app.</> },
      { q: "How do I remind someone who owes me?", text: "On the Payments page, next to each person who owes you, tap Text or Email. It opens a ready-made reminder with the amount and your Venmo, Cash App, PayPal or Zelle details. You can also nudge everyone in the app from the trip dashboard.",
        a: <>On the <b>Payments</b> page, next to each person who owes you, tap <b>Text</b> or <b>Email</b>. It opens a ready-made reminder with the amount and your Venmo, Cash App, PayPal or Zelle details. You can also nudge everyone in the app from the trip dashboard.</> },
      { q: "When does a payment count as paid?", text: "Only when the person who received the money confirms it. That way nobody can mark a debt as paid by mistake.",
        a: <>Only when the person who received the money confirms it. That way nobody can mark a debt as paid by mistake.</> },
    ],
  },
  {
    title: "Privacy and your data",
    items: [
      { q: "Who can see our trip's expenses?", text: "Only approved members of the trip. This is enforced by the database's security rules. The 4-letter code alone only shows the trip's name, destination and dates.",
        a: <>Only approved members of the trip. This is enforced by the database's security rules. The 4-letter code alone only shows the trip's name, destination and dates.</> },
      { q: "Can I get a copy of our expenses?", text: "Yes. Each trip has a printable report you can save as a PDF, and a trip recap with totals and highlights to share.",
        a: <>Yes. Each trip has a printable report you can save as a PDF, and a trip recap with totals and highlights to share.</> },
      { q: "How do I delete my account?", text: "Send us a message on the Contact page and we'll delete your account and data.",
        a: <>Send us a message on the <Link to="/contact">Contact</Link> page and we'll delete your account and data. See the <Link to="/privacy">Privacy Policy</Link> for what we store.</> },
    ],
  },
];

function FaqJsonLd() {
  useEffect(() => {
    const el = document.createElement("script");
    el.type = "application/ld+json";
    el.text = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: SECTIONS.flatMap((s) => s.items).map((i) => ({ "@type": "Question", name: i.q, acceptedAnswer: { "@type": "Answer", text: i.text } })),
    });
    document.head.appendChild(el);
    return () => el.remove();
  }, []);
  return null;
}

export default function Faq() {
  usePageMeta("FAQ: How TripSplit Works | Track My Buck", "Answers about TripSplit: is it free, how friends join, ways to split expenses, how Venmo, Cash App, PayPal and Zelle payments work, and privacy.");
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const sections = SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => !q || `${i.q} ${i.text}`.toLowerCase().includes(q)) })).filter((s) => s.items.length);

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <FaqJsonLd />
      <PageHeader title="Frequently asked questions" subtitle="How TripSplit works, in plain English." />
      <div className="relative mb-8">
        <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input className="input pl-10" type="search" placeholder="Search questions" aria-label="Search questions" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {sections.length === 0 && <p className="text-sm text-slate-500">No questions match that. <Link to="/contact" className="font-semibold text-brand">Ask us directly</Link>.</p>}
      <div className="space-y-10">
        {sections.map((s) => (
          <section key={s.title}>
            <h2 className="mb-3 text-lg font-extrabold">{s.title}</h2>
            <div className="card divide-y divide-slate-100">
              {s.items.map((i) => (
                <details key={i.q} className="group px-5 py-4" open={!!q}>
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold [&::-webkit-details-marker]:hidden">
                    {i.q}<ChevronDown size={18} className="shrink-0 text-slate-400 transition group-open:rotate-180" />
                  </summary>
                  <p className="faq-answer mt-2 text-sm leading-relaxed text-slate-600">{i.a}</p>
                </details>
              ))}
            </div>
          </section>
        ))}
      </div>
      <p className="mt-10 text-center text-sm text-slate-500">Still stuck? <Link to="/contact" className="font-semibold text-brand hover:underline">Send us a message</Link>.</p>
    </div>
  );
}
