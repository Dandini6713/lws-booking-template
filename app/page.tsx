import { notFound } from "next/navigation";
import { currentBusiness } from "@/lib/business";
import BookingFlow from "@/components/BookingFlow";
import QuoteForm from "@/components/QuoteForm";
import Chrome from "@/components/Chrome";
import { bookableDates, rulesOf } from "@/lib/slots";
import { stripeReady } from "@/lib/stripe";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ cancelled?: string }> }) {
  const { cancelled } = await searchParams;
  const biz = await currentBusiness();
  if (!biz) notFound();
  const { settings: config, features } = biz;
  const { copy, mode, brand } = config;
  const deposit = features.payments && config.payments.deposit > 0 && (stripeReady(biz) || config.demo) ? config.payments.deposit : null;

  return (
    <Chrome>
      {brand.heroImage && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="hero-img" src={brand.heroImage} alt="" />
      )}
      <header className="hero">
        <h1 className="display">{mode === "quote" ? "Get a quote" : "Book online"}</h1>
        <p>{mode === "quote" ? copy.quoteHeroLine : copy.heroLine}</p>
      </header>
      {config.demo && (
        <div className="banner banner-demo" role="note">
          <strong>This is a demo booking page from Local Web Studio.</strong> Try it as a customer would: nothing here is a
          real appointment and no money is taken. Then see the owner&apos;s side at <a href="/admin">/admin</a> (password: demo).
        </div>
      )}
      {cancelled && <div className="banner">Payment was cancelled, so nothing has been booked. You can pick a time again below.</div>}
      {mode === "quote" ? (
        <QuoteForm jobTypes={config.quoteJobTypes} />
      ) : (
        <BookingFlow
          services={config.services}
          staff={config.pickStaff ? config.staff.map(({ id, name, role, services }) => ({ id, name, role, services })) : []}
          dates={bookableDates(rulesOf(config))}
          liveSlots={features.liveSlots}
          deposit={deposit}
          policy={copy.cancellationPolicy}
        />
      )}
    </Chrome>
  );
}
