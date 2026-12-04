import astreaBlueLogoLight from "../../assets/brand/astreablue-logo-on-light.png";
import astreaBlueLogoDark from "../../assets/brand/astreablue-logo-on-dark.png";
import "./trackify-brand.css";

/** Theme-aware AstreaBlue branding for the staff dashboard shell. */
export default function TrackifyBrand({ compact = false, className = "" }) {
  return (
    <span
      className={`tk-brand ${compact ? "tk-brand--mark" : "tk-brand--wordmark"} ${className}`.trim()}
      role="img"
      aria-label="AstreaBlue"
    >
      <img className="tk-brand__image tk-brand__image--light" src={astreaBlueLogoLight} alt="" aria-hidden="true" draggable="false" />
      <img className="tk-brand__image tk-brand__image--dark" src={astreaBlueLogoDark} alt="" aria-hidden="true" draggable="false" />
    </span>
  );
}
