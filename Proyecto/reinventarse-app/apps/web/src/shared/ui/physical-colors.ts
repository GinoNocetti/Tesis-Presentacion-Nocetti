const physicalColorSamples = new Map([
  ["amarillo", "#ffd347"],
  ["arena", "#cfb58b"],
  ["azul", "#3a63aa"],
  ["azul marino", "#242e4c"],
  ["beige", "#e0ceb1"],
  ["blanco", "#fff"],
  ["borgoña", "#722f46"],
  ["celeste", "#a4cce9"],
  ["crudo", "#efe3cb"],
  ["gris", "#85878b"],
  ["marrón", "#795341"],
  ["naranja", "#ec863d"],
  ["negro", "#262626"],
  ["rojo", "#bd3838"],
  ["rosa", "#e4a2b5"],
  ["verde", "#4b805a"],
  ["verde oliva", "#747750"],
  ["verde oscuro", "#254b35"],
  ["suela", "#ad754b"],
  ["terracota", "#b65d47"],
  ["violeta", "#805799"],
]);

export const physicalColors = Array.from(
  physicalColorSamples,
  ([name, sample]) => ({
    name: name.charAt(0).toLocaleUpperCase("es-AR") + name.slice(1),
    sample,
  }),
);

export function physicalColorSample(name: string) {
  return physicalColorSamples.get(
    name
      .normalize("NFC")
      .trim()
      .replace(/\s+/gu, " ")
      .toLocaleLowerCase("es-AR"),
  );
}
