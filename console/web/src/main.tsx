import { render } from "solid-js/web";

import { Shell } from "./shell";
import { startTheme } from "./theme";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
// The theme is set before the first render, from the system colour scheme (card 21.20e).
startTheme();
render(() => <Shell />, root);
