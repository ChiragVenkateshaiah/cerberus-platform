import { render } from "solid-js/web";

import { Shell } from "./shell";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
render(() => <Shell />, root);
