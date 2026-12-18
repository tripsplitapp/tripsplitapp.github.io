import { useState } from "react";
import { Car, Plane } from "lucide-react";
import { formatMoney } from "@shared/money.ts";
import { PageHeader } from "@/components/ui";
import { estimateTripCost } from "@/lib/calculators";
import { CopyButton, Field, MoneyInput, ToolLinks, TripCta, cents, num, usePageMeta } from "./shared";

const COLORS: Record<string, string> = {
  lodging: "bg-brand", flights: "bg-sky-400", gas: "bg-amber-400", food: "bg-mint", activities: "bg-violet-500", other: "bg-slate-400",
};

function NumberInput({ value, onChange, label, suffix }: { value: string; onChange: (v: string) => void; label: string; suffix?: string }) {
  return (
    <div className="relative">
      <input className={`input ${suffix ? "pr-14" : ""}`} inputMode="decimal" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
      {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">{suffix}</span>}
    </div>
  );
}

export default function TripCostCalculator() {
  usePageMeta("Group Trip Cost Calculator: Cost Per Person | Track My Buck", "Free group trip cost calculator. Add lodging, gas or flights, food and activities to see what the trip costs each person. No sign-up.");
  const [people, setPeople] = useState("4");
  const [nights, setNights] = useState("3");
  const [lodging, setLodging] = useState("");
  const [travel, setTravel] = useState<"drive" | "fly">("drive");
  const [flight, setFlight] = useState("");
  const [miles, setMiles] = useState("");
  const [mpg, setMpg] = useState("28");
  const [gas, setGas] = useState("3.50");
  const [cars, setCars] = useState("1");
  const [food, setFood] = useState("");
  const [activities, setActivities] = useState("");
  const [other, setOther] = useState("");

  const r = estimateTripCost({
    people: num(people) || 1, nights: num(nights), lodgingPerNight: cents(lodging),
    flightPerPerson: travel === "fly" ? cents(flight) : 0,
    driveMiles: travel === "drive" ? num(miles) : 0, mpg: num(mpg), gasPerGallon: cents(gas), cars: num(cars),
    foodPerPersonPerDay: cents(food), activitiesPerPerson: cents(activities), other: cents(other),
  });
  const shown = r.lines.filter((l) => l.total > 0);
  const n = Math.max(1, Math.floor(num(people) || 1));
  const text = [
    `Trip estimate for ${n} ${n === 1 ? "person" : "people"}, ${r.days} ${r.days === 1 ? "day" : "days"}:`,
    ...shown.map((l) => `${l.label}: ${formatMoney(l.total)}`),
    `Total: ${formatMoney(r.total)}`,
    `About ${formatMoney(r.perPerson)} each`,
  ].join("\n");

  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <PageHeader title="Trip cost calculator" subtitle="Work out what a group trip costs each person before you book. Free, no sign-up." />
      <div className="grid gap-6 md:grid-cols-[1.2fr_1fr]">
        <div className="card space-y-6 p-6">
          <div className="grid grid-cols-2 gap-4">
            <Field label="People going"><NumberInput label="People going" value={people} onChange={setPeople} /></Field>
            <Field label="Nights"><NumberInput label="Nights" value={nights} onChange={setNights} /></Field>
          </div>
          <Field label="Lodging per night, whole group" hint="The total for the Airbnb, hotel rooms or campsite, per night."><MoneyInput value={lodging} onChange={setLodging} ariaLabel="Lodging per night" /></Field>

          <div>
            <span className="label">Getting there</span>
            <div className="mb-3 inline-flex rounded-xl bg-slate-100 p-1">
              {([["drive", "Driving", Car], ["fly", "Flying", Plane]] as const).map(([id, label, Icon]) => (
                <button key={id} type="button" aria-pressed={travel === id} onClick={() => setTravel(id)}
                  className={`flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition ${travel === id ? "bg-white text-ink shadow-sm" : "text-slate-600"}`}><Icon size={15} /> {label}</button>
              ))}
            </div>
            {travel === "fly" ? (
              <Field label="Flight or ticket per person"><MoneyInput value={flight} onChange={setFlight} ariaLabel="Flight per person" /></Field>
            ) : (
              <div className="grid grid-cols-2 gap-4">
                <Field label="Round-trip miles"><NumberInput label="Round-trip miles" value={miles} onChange={setMiles} suffix="miles" /></Field>
                <Field label="Cars"><NumberInput label="Cars" value={cars} onChange={setCars} /></Field>
                <Field label="Fuel economy"><NumberInput label="Miles per gallon" value={mpg} onChange={setMpg} suffix="mpg" /></Field>
                <Field label="Gas price per gallon"><MoneyInput value={gas} onChange={setGas} ariaLabel="Gas price per gallon" /></Field>
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Food per person, per day"><MoneyInput value={food} onChange={setFood} ariaLabel="Food per person per day" /></Field>
            <Field label="Activities per person" hint="Tickets, tours, lift passes."><MoneyInput value={activities} onChange={setActivities} ariaLabel="Activities per person" /></Field>
          </div>
          <Field label="Anything else, whole group" hint="Parking, tolls, groceries, a boat rental."><MoneyInput value={other} onChange={setOther} ariaLabel="Other costs" /></Field>
        </div>

        <div className="card flex h-fit flex-col p-6 md:sticky md:top-24">
          <p className="text-sm font-semibold text-slate-500">Cost per person</p>
          <p className="mt-1 font-display text-5xl font-extrabold text-brand">{formatMoney(r.perPerson)}</p>
          <p className="mt-1 text-sm text-slate-500">About {formatMoney(r.perPersonPerDay)} a day over {r.days} {r.days === 1 ? "day" : "days"}</p>
          {r.total > 0 && (
            <div className="mt-6 flex h-3 overflow-hidden rounded-full bg-slate-100" aria-hidden>
              {shown.map((l) => <div key={l.id} className={COLORS[l.id]} style={{ width: `${(l.total / r.total) * 100}%` }} />)}
            </div>
          )}
          <dl className="mt-4 space-y-2 text-sm">
            {r.lines.map((l) => (
              <div key={l.id} className={`flex items-center justify-between ${l.total ? "" : "text-slate-400"}`}>
                <dt className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${COLORS[l.id]}`} />{l.label}</dt>
                <dd>{formatMoney(l.total)}</dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-slate-100 pt-2 font-bold"><dt>Group total</dt><dd>{formatMoney(r.total)}</dd></div>
          </dl>
          <div className="mt-6"><CopyButton text={text} label="Copy estimate for the group chat" /></div>
        </div>
      </div>
      <TripCta text="Once you go, TripSplit tracks what everyone really spends, sets a budget and tells you who owes whom." />
      <ToolLinks current="trip" />
    </div>
  );
}
