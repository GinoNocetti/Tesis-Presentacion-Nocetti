import { Link } from "react-router";
import { browse, shop } from "./catalog-client.js";
import { ShopIcon } from "./ShopIcon.js";

const whatsapp = String(import.meta.env.VITE_SHOP_WHATSAPP ?? "").trim();
const instagram = String(import.meta.env.VITE_SHOP_INSTAGRAM ?? "").trim();
const instagramProfile =
  /^(?:https:\/\/(?:www\.)?instagram\.com\/)?([a-z0-9_][a-z0-9_.]{0,29})\/?$/iu.exec(
    instagram,
  )?.[1];
const channels = [
  ...(/^[1-9]\d{7,14}$/u.test(whatsapp)
    ? [
        {
          icon: "whatsapp" as const,
          label: "Consultanos por WhatsApp",
          href: `https://wa.me/${whatsapp}`,
        },
      ]
    : []),
  ...(instagramProfile && !instagramProfile.endsWith(".")
    ? [
        {
          label: "Encontranos en Instagram",
          icon: "instagram" as const,
          href: `https://www.instagram.com/${instagramProfile}/`,
        },
      ]
    : []),
];

function ContactLinks({
  omitInstagram = false,
}: {
  readonly omitInstagram?: boolean;
}) {
  return channels
    .filter(({ icon }) => !omitInstagram || icon !== "instagram")
    .map(({ icon, label, href }) => (
      <a className="shop-contact-link" key={href} href={href} rel="noreferrer">
        <ShopIcon name={icon} />
        {label}
      </a>
    ));
}

export function SupplierSection() {
  return (
    <section
      className="shop-supplier"
      id="proveedoras"
      aria-labelledby="shop-supplier-title"
      tabIndex={-1}
    >
      <div className="shop-supplier-heading">
        <h2 id="shop-supplier-title">¿Querés convertirte en proveedora?</h2>
        {channels.length > 0 && (
          <div className="shop-inline-actions">
            <ContactLinks />
          </div>
        )}
      </div>
      <ol className="shop-supplier-steps">
        <li>
          <h3>Traé tus prendas</h3>
          <p>
            Llevá al local las prendas que quieras ofrecer, en perfecto estado.
          </p>
        </li>
        <li>
          <h3>Revisamos lo que podemos recibir</h3>
          <p>
            Registramos las prendas aceptadas para venderlas en consignación.
          </p>
        </li>
        <li>
          <h3>Cuando se vende una prenda</h3>
          <p>
            Reinventarse fija el precio de venta. Cuando se vende tu prenda, se
            acredita en tu cuenta la parte que te corresponde.
          </p>
        </li>
      </ol>
    </section>
  );
}

export function ShopFooter() {
  const instagramChannel = channels.find(({ icon }) => icon === "instagram");
  return (
    <footer className="shop-footer">
      <div className="shop-width shop-footer-grid">
        <div className="shop-footer-location">
          <h2>El local</h2>
          <address>Colón 476, Oliva, Córdoba</address>
          <p>
            Lunes a viernes de 17:00 a 19:30
            <br />
            Sábados de 09:00 a 12:30 y de 17:00 a 19:30
          </p>
          {instagramChannel ? (
            <a
              className="shop-contact-link"
              href={instagramChannel.href}
              rel="noreferrer"
            >
              <ShopIcon name="instagram" /> Visitanos en Instagram
            </a>
          ) : (
            <span className="shop-contact-link">
              <ShopIcon name="instagram" /> Visitanos en Instagram
            </span>
          )}
        </div>
        <div className="shop-footer-brand">
          <Link className="shop-brand" to={shop}>
            Reinventarse
          </Link>
          <p>Indumentaria y calzado de segunda mano</p>
        </div>
        <div className="shop-footer-links">
          <h2>Explorá la tienda</h2>
          <nav aria-label="Enlaces del pie de página">
            <Link to={shop}>Inicio</Link>
            <Link to={browse}>Catálogo</Link>
            <Link to={`${shop}/favoritos`}>Favoritos</Link>
            <Link to={`${shop}#proveedoras`}>Convertite en proveedora</Link>
            <ContactLinks omitInstagram />
          </nav>
        </div>
      </div>
    </footer>
  );
}
