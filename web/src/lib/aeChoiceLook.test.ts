import { describe, expect, it } from "vitest";
import {
  aeChoicePictures,
  aeRecommendedIndex,
  aeStripPictures,
  aeTileColumns,
} from "./aeChoiceLook";
import type { AeWaitingItem } from "./aeWaitingCards";

const item = (over: Partial<AeWaitingItem>) => over as AeWaitingItem;
const pic = (n: string) => ({ path: `/out/${n}.png`, session_id: "s" });

describe("aeRecommendedIndex", () => {
  it("takes an integer index inside the choices, and nothing else", () => {
    const choices = ["a", "b", "c"];
    expect(aeRecommendedIndex(item({ recommended: 2 }), choices)).toBe(2);
    expect(aeRecommendedIndex(item({ recommended: 0 }), choices)).toBe(0);
    expect(aeRecommendedIndex(item({ recommended: 3 }), choices)).toBeNull();
    expect(aeRecommendedIndex(item({ recommended: -1 }), choices)).toBeNull();
    expect(aeRecommendedIndex(item({ recommended: 1.5 }), choices)).toBeNull();
    expect(aeRecommendedIndex(item({ recommended: null }), choices)).toBeNull();
    expect(aeRecommendedIndex(item({}), choices)).toBeNull();
  });
});

describe("aeChoicePictures", () => {
  it("returns the pictures only when there is one per choice", () => {
    expect(
      aeChoicePictures(item({ choice_pictures: [pic("a"), pic("b")] }), ["x", "y"]),
    ).toHaveLength(2);
    expect(aeChoicePictures(item({ choice_pictures: [pic("a")] }), ["x", "y"])).toBeNull();
    expect(aeChoicePictures(item({ choice_pictures: [] }), [])).toBeNull();
    expect(aeChoicePictures(item({}), ["x"])).toBeNull();
  });
});

describe("aeTileColumns", () => {
  it("re-flows by the card's own width: pairs from 300 px, two up from 440, three from 600", () => {
    expect(aeTileColumns(3, true)).toBe("@min-[440px]/card:grid-cols-2");
    expect(aeTileColumns(2, false)).toBe("@min-[300px]/card:grid-cols-2");
    expect(aeTileColumns(4, false)).toBe("@min-[440px]/card:grid-cols-2");
    expect(aeTileColumns(3, false)).toBe(
      "@min-[440px]/card:grid-cols-2 @min-[600px]/card:grid-cols-3",
    );
  });
});

describe("aeStripPictures", () => {
  it("strips plain pictures, else choice pictures that do not line up, and nothing beside tiles", () => {
    const tiles = [pic("a"), pic("b")];
    expect(aeStripPictures(item({ pictures: [], choice_pictures: tiles }), tiles)).toEqual([]);
    expect(aeStripPictures(item({ pictures: [], choice_pictures: [pic("a")] }), null)).toEqual([pic("a")]);
    expect(aeStripPictures(item({ pictures: [pic("p")], choice_pictures: [pic("a")] }), null)).toEqual(
      [pic("p")],
    );
    expect(aeStripPictures(item({ pictures: [] }), null)).toEqual([]);
  });
});
