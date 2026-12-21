import { currentBusiness, single } from "@/lib/business";

/** Header and footer shared by every customer page. */
export default async function Chrome({ children }: { children: React.ReactNode }) {
  const b = ((await currentBusiness()) ?? single).settings.business;
  return (
    <div className="shell">
      <nav className="topbar">
        <a href="/" className="wordmark">
          {b.name}
        </a>
        <a href={`tel:${b.phone.replace(/\s/g, "")}`} className="toplink">
          {b.phone}
        </a>
      </nav>
      <main>{children}</main>
      <footer className="footer">
        <span>{b.address}</span>
        <span>
          <a href={`mailto:${b.email}`}>{b.email}</a>
          {b.website && (
            <>
              {", "}
              <a href={b.website}>{b.website.replace(/^https?:\/\//, "")}</a>
            </>
          )}
        </span>
      </footer>
    </div>
  );
}
