import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentBusiness } from "@/lib/business";
import { isOwner } from "@/lib/auth";
import { isDemo, listBookings } from "@/lib/store";
import AdminBoard from "@/components/AdminBoard";
import { topUpDemo } from "@/lib/demo";
import Login from "@/components/Login";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bookings", robots: { index: false, follow: false } };

export default async function Admin() {
  const biz = await currentBusiness();
  if (!biz) notFound();
  const { settings: config, features } = biz;
  if (!features.dashboard) {
    return (
      <div className="shell" style={{ padding: "64px 20px" }}>
        <h1 className="display">Not included</h1>
        <p>The bookings dashboard is part of the Standard and Premium packages. New bookings arrive by email.</p>
      </div>
    );
  }
  if (!(await isOwner(biz))) return <Login name={config.business.name} demo={isDemo || (config.demo === true && !biz.adminHash)} />;

  // A demo's sample week fills itself in on first look, not only when the daily job runs.
  if (config.demo) await topUpDemo(biz).catch((e) => console.error("[demo top up]", e));
  const bookings = await listBookings(biz);
  return (
    <AdminBoard
      bookings={bookings}
      name={config.business.name}
      tz={config.hours.timezone}
      demo={isDemo || config.demo === true}
      mode={config.mode}
      services={config.services.map(({ id, price }) => ({ id, price }))}
      staff={config.staff.map(({ id, name }) => ({ id, name }))}
    />
  );
}
