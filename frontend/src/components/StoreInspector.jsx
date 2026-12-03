import { Check, ExternalLink, Mail, MapPin, Phone, Plus } from "lucide-react";

const BACKEND_URL = "http://localhost:8000";

export default function StoreInspector({ store, isSelected, onToggleSelect }) {
  return (
    <section className="right-col">
      {!store ? (
        <div className="inspector-empty">
          <div className="inspector-empty-title">Store Inspector</div>
          <p>
            Search for stores on the left or click any store to view its physical
            location, contact number, and homepage preview.
          </p>
        </div>
      ) : (
        <>
          <div className="inspector-header">
            <div className="inspector-title-wrap">
              <h2>{store.name}</h2>
              <span className="inspector-sub">{store.base_url}</span>
            </div>
          </div>

          <div className="inspector-banner">
            {store.screenshot_url ? (
              <img src={`${BACKEND_URL}${store.screenshot_url}`} alt={store.name} />
            ) : (
              <span>
                {store.status === "scanning"
                  ? "Capturing store homepage..."
                  : "No homepage preview"}
              </span>
            )}
          </div>

          {(store.summary || store.reason) && (
            <p className="inspector-desc">{store.summary || store.reason}</p>
          )}

          <div className="store-contact-list">
            <div className="contact-row">
              <MapPin size={15} />
              <span>{store.address || "Physical address not listed"}</span>
            </div>
            <div className="contact-row">
              <Phone size={15} />
              <span>{store.phone || "Phone number not listed"}</span>
            </div>
            <div className="contact-row">
              <Mail size={15} />
              <span>{store.email || "Email not listed"}</span>
            </div>
          </div>

          <div className="inspector-actions">
            <button
              type="button"
              className={`btn-primary ${isSelected ? "saved" : ""}`}
              onClick={() => onToggleSelect(store)}
            >
              {isSelected ? <Check size={15} /> : <Plus size={15} />}
              <span>{isSelected ? "Selected for Search" : "Select Store"}</span>
            </button>

            {store.base_url && (
              <a
                className="btn-secondary"
                href={store.base_url}
                target="_blank"
                rel="noreferrer"
              >
                <span>Visit Site</span>
                <ExternalLink size={14} />
              </a>
            )}
          </div>
        </>
      )}
    </section>
  );
}
