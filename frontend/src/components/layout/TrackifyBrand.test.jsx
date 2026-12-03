import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import TrackifyBrand from "./TrackifyBrand";

describe("TrackifyBrand", () => {
  it("renders one accessible, theme-aware wordmark", () => {
    const { container } = render(<TrackifyBrand />);
    expect(screen.getByRole("img", { name: "AstreaBlue" })).toBeInTheDocument();
    expect(container.querySelectorAll(".tk-brand__image")).toHaveLength(2);
    expect(container.querySelector(".tk-brand--wordmark")).toBeInTheDocument();
  });

  it("renders the compact mark for a collapsed sidebar", () => {
    const { container } = render(<TrackifyBrand compact />);
    expect(container.querySelector(".tk-brand--mark")).toBeInTheDocument();
  });

  it("uses AstreaBlue artwork for both dashboard themes", () => {
    const { container } = render(<TrackifyBrand />);
    const sources = [...container.querySelectorAll(".tk-brand__image")].map((image) => image.getAttribute("src"));
    expect(sources).toHaveLength(2);
    expect(sources.every((source) => source.includes("astreablue-logo"))).toBe(true);
  });
});
