import {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  useGrokTheme,
  type CSSProperties,
  type PointerEvent,
} from "./runtime.js";
import { createBrainRenderer } from "./brain-gl.js";

// ============================================================================
// 1. TYPES & DATA STRUCTURES
// ============================================================================

type Vec3 = [number, number, number];

interface RawMeshData {
  v: number[]; // Quantized XYZ * 1000 in normalized scene space (from Blender 4.3.2 + FreeSurfer MRI)
  o: number[]; // Outline / sulcal-crest edge index pairs
  e: number[]; // Interior wireframe edge index pairs
}

type Division =
  | "Frontal Lobe"
  | "Parietal Lobe"
  | "Temporal Lobe"
  | "Occipital Lobe"
  | "Insular & Cingulate"
  | "Limbic System"
  | "Basal Ganglia & Reward"
  | "Diencephalon"
  | "White Matter"
  | "Brainstem"
  | "Cerebellum";

interface BrainRegionMeta {
  id: string;
  name: string;
  shortName: string;
  division: Division;
  brodmann: string;
  mni: string;
  bilateral: boolean;
  centroid: Vec3; // MNI mm (right hemisphere if bilateral)
  whatItIs: string;
  whatItDoes: string;
}

type TriggerCategory = "Emotions" | "Conditions" | "Sensory & Pain" | "Cognition";

// [fromId, toId, "excite" | "inhibit"]
type PathwayLink = [string, string, "excite" | "inhibit"];

interface CircuitTrigger {
  id: string;
  label: string;
  category: TriggerCategory;
  alsoIn?: TriggerCategory[];
  neonHex: string;      // Cause (Driver) neon color
  secondaryHex: string; // Result (Downstream) neon color
  causeRegions: string[];
  resultRegions: string[];
  regulatorRegions: string[];
  pathwayLinks: PathwayLink[];
  simpleSummary: string;
  neurotransmitters: string[];
  sources: string;
}

interface DecodedRegion {
  meta: BrainRegionMeta;
  verts: Vec3[];
  outlineEdges: Array<[number, number]>;
  innerEdges: Array<[number, number]>;
  centroids3D: Vec3[];
  isDeep: boolean;
}

// ============================================================================
// 2. BLENDER 4.3.2 + REAL MRI FREESURFER FSAVERAGE5 WIREFRAME GEOMETRY
// ============================================================================

const BLENDER_MESH_DATA: Record<string, RawMeshData> = {}; // old wireframe data removed; the solid mesh loads from brain-mesh.bin

function mniToScene(x: number, y: number, z: number): Vec3 {
  const s = 1 / 78;
  return [x * s, (z - 6) * s, (y + 15) * s];
}

// ============================================================================
// 3. 45-STRUCTURE NEUROANATOMY ATLAS (WITH SIMPLE "WHAT IT IS / WHAT IT DOES")
// ============================================================================

const BRAIN_REGIONS: BrainRegionMeta[] = [
  // --- FRONTAL LOBE (7) ---
  {
    id: "dlpfc",
    name: "Dorsolateral Prefrontal Cortex",
    shortName: "dlPFC",
    division: "Frontal Lobe",
    brodmann: "BA 9, 46",
    mni: "±40, +34, +32",
    bilateral: true,
    centroid: [42, 34, 32],
    whatItIs: "The outer front-upper surface of your frontal lobe.",
    whatItDoes: "Handles focus, working memory, planning, and calming down strong emotions.",
  },
  {
    id: "vmpfc",
    name: "Ventromedial Prefrontal Cortex",
    shortName: "vmPFC",
    division: "Frontal Lobe",
    brodmann: "BA 10, 11, 32",
    mni: "±8, +48, -6",
    bilateral: true,
    centroid: [10, 48, -4],
    whatItIs: "The lower middle area right behind your forehead.",
    whatItDoes: "Weighs gut feelings and values, helps you feel safe, and puts the brakes on fear.",
  },
  {
    id: "ofc",
    name: "Orbitofrontal Cortex",
    shortName: "OFC",
    division: "Frontal Lobe",
    brodmann: "BA 11, 47",
    mni: "±26, +38, -14",
    bilateral: true,
    centroid: [26, 38, -14],
    whatItIs: "The bottom surface of your frontal lobe resting above your eyes.",
    whatItDoes: "Judges reward vs. risk, updates habits when outcomes change, and checks impulses.",
  },
  {
    id: "vlpfc",
    name: "Broca's Area / Ventrolateral PFC",
    shortName: "vlPFC / Broca",
    division: "Frontal Lobe",
    brodmann: "BA 44, 45, 47",
    mni: "±48, +24, +6",
    bilateral: true,
    centroid: [48, 24, 8],
    whatItIs: "The lower side of your frontal lobe near your temples.",
    whatItDoes: "Builds spoken language (left side) and helps stop unwanted reactions.",
  },
  {
    id: "m1",
    name: "Primary Motor Cortex",
    shortName: "M1",
    division: "Frontal Lobe",
    brodmann: "BA 4",
    mni: "±36, -18, +56",
    bilateral: true,
    centroid: [36, -16, 54],
    whatItIs: "A ribbon running across the top of the brain like a headband.",
    whatItDoes: "Sends direct movement commands down to your muscles.",
  },
  {
    id: "sma",
    name: "Premotor & Supplementary Motor Area",
    shortName: "SMA / Premotor",
    division: "Frontal Lobe",
    brodmann: "BA 6",
    mni: "±22, +2, +58",
    bilateral: true,
    centroid: [24, 4, 56],
    whatItIs: "The strip right in front of your primary motor cortex.",
    whatItDoes: "Plans and sequences movements before your muscles actually move.",
  },
  {
    id: "fef",
    name: "Frontal Eye Fields",
    shortName: "FEF",
    division: "Frontal Lobe",
    brodmann: "BA 8",
    mni: "±34, +14, +46",
    bilateral: true,
    centroid: [34, 14, 44],
    whatItIs: "A small control patch on the upper side of the frontal lobe.",
    whatItDoes: "Steers voluntary eye movements and shifts your visual attention.",
  },

  // --- PARIETAL LOBE (4) ---
  {
    id: "s1",
    name: "Primary Somatosensory Cortex",
    shortName: "S1",
    division: "Parietal Lobe",
    brodmann: "BA 1, 2, 3",
    mni: "±40, -30, +54",
    bilateral: true,
    centroid: [40, -30, 52],
    whatItIs: "A body-map strip sitting just behind the motor cortex.",
    whatItDoes: "Processes touch, pressure, temperature, body position, and where pain hurts.",
  },
  {
    id: "spl",
    name: "Superior Parietal Lobule",
    shortName: "SPL",
    division: "Parietal Lobe",
    brodmann: "BA 5, 7",
    mni: "±26, -58, +54",
    bilateral: true,
    centroid: [26, -56, 52],
    whatItIs: "The upper back-top region of the parietal lobe.",
    whatItDoes: "Tracks where objects are in space and guides your hands to reach them.",
  },
  {
    id: "ipl",
    name: "Inferior Parietal Lobule / TPJ",
    shortName: "IPL / TPJ",
    division: "Parietal Lobe",
    brodmann: "BA 39, 40",
    mni: "±50, -50, +34",
    bilateral: true,
    centroid: [50, -50, 32],
    whatItIs: "The junction where parietal, temporal, and occipital lobes meet.",
    whatItDoes: "Combines senses, helps read words, and lets you imagine another person's perspective.",
  },
  {
    id: "precuneus",
    name: "Precuneus",
    shortName: "Precuneus",
    division: "Parietal Lobe",
    brodmann: "BA 7 (medial)",
    mni: "±8, -62, +42",
    bilateral: true,
    centroid: [9, -62, 42],
    whatItIs: "A hidden inner wall in the upper back center of the brain.",
    whatItDoes: "Powers mental imagery, daydreaming, and picturing memories in your mind's eye.",
  },

  // --- TEMPORAL LOBE (5) ---
  {
    id: "stg",
    name: "Auditory Cortex & Wernicke's (STG)",
    shortName: "STG / A1",
    division: "Temporal Lobe",
    brodmann: "BA 22, 41, 42",
    mni: "±56, -24, +6",
    bilateral: true,
    centroid: [58, -24, 6],
    whatItIs: "The upper ridge of the temporal lobe just above your ears.",
    whatItDoes: "Decodes sound, music, tone of voice, and the meaning of spoken words.",
  },
  {
    id: "mtg",
    name: "Middle Temporal Gyrus",
    shortName: "MTG",
    division: "Temporal Lobe",
    brodmann: "BA 21",
    mni: "±58, -28, -10",
    bilateral: true,
    centroid: [58, -28, -10],
    whatItIs: "The middle outer band of the temporal lobe on each side.",
    whatItDoes: "Stores word meanings, facts, and helps you recognize familiar voices and motion.",
  },
  {
    id: "itg",
    name: "Inferior Temporal Gyrus",
    shortName: "ITG",
    division: "Temporal Lobe",
    brodmann: "BA 20",
    mni: "±50, -34, -24",
    bilateral: true,
    centroid: [50, -34, -24],
    whatItIs: "The lower outer edge of the temporal lobe.",
    whatItDoes: "Recognizes complex visual objects, shapes, and categories.",
  },
  {
    id: "fusiform",
    name: "Fusiform Gyrus",
    shortName: "Fusiform",
    division: "Temporal Lobe",
    brodmann: "BA 37",
    mni: "±38, -54, -18",
    bilateral: true,
    centroid: [38, -54, -18],
    whatItIs: "A spindle-shaped ridge along the underside of the brain.",
    whatItDoes: "Specializes in recognizing faces, facial expressions, and written words.",
  },
  {
    id: "temporal_pole",
    name: "Temporal Pole & Piriform Cortex",
    shortName: "Temporal Pole",
    division: "Temporal Lobe",
    brodmann: "BA 38",
    mni: "±38, +14, -28",
    bilateral: true,
    centroid: [38, 14, -26],
    whatItIs: "The rounded front tip of each temporal lobe.",
    whatItDoes: "Ties smells, faces, and social knowledge to personal emotions and memories.",
  },

  // --- OCCIPITAL LOBE (2) ---
  {
    id: "v1",
    name: "Primary Visual Cortex (V1)",
    shortName: "V1",
    division: "Occipital Lobe",
    brodmann: "BA 17",
    mni: "±10, -88, +2",
    bilateral: true,
    centroid: [12, -88, 2],
    whatItIs: "The very back inner tip of your brain.",
    whatItDoes: "First cortical stop for eyesight—maps edges, brightness, color, and depth.",
  },
  {
    id: "v2_v5",
    name: "Associative Visual Cortex (V2–V5)",
    shortName: "V2–V5",
    division: "Occipital Lobe",
    brodmann: "BA 18, 19",
    mni: "±32, -80, +10",
    bilateral: true,
    centroid: [32, -80, 10],
    whatItIs: "The outer visual shell wrapping around V1 at the back of the head.",
    whatItDoes: "Detects movement, combines colors and shapes, and builds full visual scenes.",
  },

  // --- INSULAR & CINGULATE CORTEX (5) ---
  {
    id: "ains",
    name: "Anterior Insula",
    shortName: "aINS",
    division: "Insular & Cingulate",
    brodmann: "BA 13 (anterior)",
    mni: "±36, +16, +2",
    bilateral: true,
    centroid: [36, 14, 2],
    whatItIs: "A hidden island of cortex tucked deep behind your temples.",
    whatItDoes: "Turns body signals (heartbeat, gut feeling) into conscious feelings like disgust, dread, or empathy.",
  },
  {
    id: "pins",
    name: "Posterior Insula",
    shortName: "pINS",
    division: "Insular & Cingulate",
    brodmann: "BA 13 (posterior)",
    mni: "±38, -14, +6",
    bilateral: true,
    centroid: [38, -12, 6],
    whatItIs: "The back half of the hidden insular cortex.",
    whatItDoes: "Measures raw internal body sensations—heat, itch, taste, and physical pain intensity.",
  },
  {
    id: "dacc",
    name: "Dorsal Anterior Cingulate (dACC)",
    shortName: "dACC",
    division: "Insular & Cingulate",
    brodmann: "BA 24, 32",
    mni: "±6, +22, +28",
    bilateral: true,
    centroid: [7, 22, 28],
    whatItIs: "An arched inner strip sitting right above the corpus callosum.",
    whatItDoes: "Flags errors, conflict, and emotional pain, and cranks up alertness when something matters.",
  },
  {
    id: "sgacc",
    name: "Subgenual ACC (BA 25)",
    shortName: "sgACC (BA 25)",
    division: "Insular & Cingulate",
    brodmann: "BA 25",
    mni: "±5, +24, -10",
    bilateral: true,
    centroid: [6, 24, -8],
    whatItIs: "A small mood hub tucked right underneath the front curve of the corpus callosum.",
    whatItDoes: "Regulates deep mood and sadness; often overactive in grief and clinical depression.",
  },
  {
    id: "pcc",
    name: "Posterior Cingulate Cortex",
    shortName: "PCC",
    division: "Insular & Cingulate",
    brodmann: "BA 23, 31",
    mni: "±6, -46, +26",
    bilateral: true,
    centroid: [7, -46, 26],
    whatItIs: "The back curve of the inner cingulate belt.",
    whatItDoes: "Links autobiographical memories and self-reflection inside the brain's Default Mode Network.",
  },

  // --- LIMBIC SYSTEM (7) ---
  {
    id: "amygdala",
    name: "Amygdala",
    shortName: "Amygdala",
    division: "Limbic System",
    brodmann: "Subcortical",
    mni: "±22, -4, -18",
    bilateral: true,
    centroid: [22, -4, -18],
    whatItIs: "An almond-shaped cluster deep inside each temporal lobe.",
    whatItDoes: "Acts as your threat alarm, triggering fear or anger and tagging memories as emotionally important.",
  },
  {
    id: "hippocampus",
    name: "Hippocampus",
    shortName: "Hippocampus",
    division: "Limbic System",
    brodmann: "Allocortex (CA1–CA3)",
    mni: "±26, -24, -14",
    bilateral: true,
    centroid: [26, -24, -14],
    whatItIs: "A curved, seahorse-shaped structure sitting right behind the amygdala.",
    whatItDoes: "Turns short-term experiences into long-term memories and builds mental maps of places.",
  },
  {
    id: "parahippocampal",
    name: "Parahippocampal & Entorhinal Cortex",
    shortName: "Parahippocampal",
    division: "Limbic System",
    brodmann: "BA 28, 34, 36",
    mni: "±24, -26, -24",
    bilateral: true,
    centroid: [24, -26, -24],
    whatItIs: "The folded cortical ridge wrapping directly under the hippocampus.",
    whatItDoes: "Acts as the main doorway feeding places, scenes, and context into the hippocampus.",
  },
  {
    id: "fornix",
    name: "Fornix",
    shortName: "Fornix",
    division: "Limbic System",
    brodmann: "White Matter Tract",
    mni: "±6, -10, +10",
    bilateral: true,
    centroid: [6, -10, 10],
    whatItIs: "A graceful C-shaped bundle of nerve fibers arching through the center of the brain.",
    whatItDoes: "Carries memory signals out of the hippocampus to deeper relay hubs.",
  },
  {
    id: "mammillary",
    name: "Mammillary Bodies",
    shortName: "Mammillary",
    division: "Limbic System",
    brodmann: "Hypothalamic/Limbic",
    mni: "±4, -10, -16",
    bilateral: true,
    centroid: [4, -10, -16],
    whatItIs: "A pair of tiny round spheres at the base of the fornix.",
    whatItDoes: "Relays memory signals from the hippocampus up to the thalamus for vivid recall.",
  },
  {
    id: "bnst",
    name: "Septal Nuclei & BNST",
    shortName: "BNST / Septum",
    division: "Limbic System",
    brodmann: "Extended Amygdala",
    mni: "±6, +4, -2",
    bilateral: true,
    centroid: [6, 4, -2],
    whatItIs: "Deep midline emotion nuclei bridging the amygdala and hypothalamus.",
    whatItDoes: "Drives lingering anxiety over uncertain threats (BNST) and social comfort/bonding (septum).",
  },
  {
    id: "olfactory",
    name: "Olfactory Bulb & Tract",
    shortName: "Olfactory Bulb",
    division: "Limbic System",
    brodmann: "CN I",
    mni: "±8, +34, -20",
    bilateral: true,
    centroid: [8, 34, -20],
    whatItIs: "Slender nerve stalks resting right underneath the front of the brain.",
    whatItDoes: "Receives scent signals from your nose and sends them straight to emotion and memory hubs.",
  },

  // --- BASAL GANGLIA & REWARD (6) ---
  {
    id: "nacc",
    name: "Nucleus Accumbens",
    shortName: "NAcc",
    division: "Basal Ganglia & Reward",
    brodmann: "Ventral Striatum",
    mni: "±10, +12, -8",
    bilateral: true,
    centroid: [10, 12, -8],
    whatItIs: "A deep reward hub nestled where the front striatum meets the limbic system.",
    whatItDoes: "Generates motivation, craving, excitement, and the feeling of pleasure from dopamine.",
  },
  {
    id: "caudate",
    name: "Caudate Nucleus",
    shortName: "Caudate",
    division: "Basal Ganglia & Reward",
    brodmann: "Dorsal Striatum",
    mni: "±14, +10, +10",
    bilateral: true,
    centroid: [14, 10, 10],
    whatItIs: "A long C-shaped comma curling around the thalamus.",
    whatItDoes: "Helps pick goal-directed actions, learn from feedback, and switch mental gears.",
  },
  {
    id: "putamen",
    name: "Putamen",
    shortName: "Putamen",
    division: "Basal Ganglia & Reward",
    brodmann: "Dorsal Striatum",
    mni: "±26, +2, +2",
    bilateral: true,
    centroid: [26, 2, 2],
    whatItIs: "A large shell-shaped nucleus deep beneath the insula.",
    whatItDoes: "Controls smooth muscle movements and automates practiced habits.",
  },
  {
    id: "globus_pallidus",
    name: "Globus Pallidus",
    shortName: "Globus Pallidus",
    division: "Basal Ganglia & Reward",
    brodmann: "Pallidum",
    mni: "±18, -2, 0",
    bilateral: true,
    centroid: [18, -2, 0],
    whatItIs: "A wedge-shaped gatekeeper tucked directly inside the putamen.",
    whatItDoes: "Acts as a brake on the thalamus to prevent unwanted or jerky movements.",
  },
  {
    id: "substantia_nigra",
    name: "Substantia Nigra",
    shortName: "Substantia Nigra",
    division: "Basal Ganglia & Reward",
    brodmann: "Midbrain",
    mni: "±10, -18, -14",
    bilateral: true,
    centroid: [10, -18, -14],
    whatItIs: "A dark, dopamine-rich crescent deep in the upper midbrain.",
    whatItDoes: "Supplies dopamine to the striatum so movements start smoothly; lost in Parkinson's.",
  },
  {
    id: "vta",
    name: "Ventral Tegmental Area (VTA)",
    shortName: "VTA",
    division: "Basal Ganglia & Reward",
    brodmann: "Midbrain",
    mni: "±4, -18, -15",
    bilateral: true,
    centroid: [4, -18, -15],
    whatItIs: "A tiny dopamine factory near the center of the midbrain.",
    whatItDoes: "Fires dopamine bursts to the Nucleus Accumbens and prefrontal cortex for reward and drive.",
  },

  // --- DIENCEPHALON (4) ---
  {
    id: "thalamus",
    name: "Thalamus",
    shortName: "Thalamus",
    division: "Diencephalon",
    brodmann: "Diencephalon",
    mni: "±12, -18, +6",
    bilateral: true,
    centroid: [12, -18, 6],
    whatItIs: "Two egg-shaped relay stations sitting right in the dead center of your brain.",
    whatItDoes: "Routes almost every sense (sight, sound, touch, pain, taste) and motor loop to the cortex.",
  },
  {
    id: "hypothalamus",
    name: "Hypothalamus",
    shortName: "Hypothalamus",
    division: "Diencephalon",
    brodmann: "Diencephalon",
    mni: "±5, -4, -12",
    bilateral: true,
    centroid: [5, -4, -12],
    whatItIs: "A pearl-sized control center tucked just below the thalamus.",
    whatItDoes: "Runs body balance—stress hormones, heart rate, hunger, temperature, sleep, and oxytocin.",
  },
  {
    id: "pineal",
    name: "Pineal Gland",
    shortName: "Pineal",
    division: "Diencephalon",
    brodmann: "Epithalamus",
    mni: "0, -28, +2",
    bilateral: false,
    centroid: [0, -28, 2],
    whatItIs: "A tiny pinecone-shaped gland sitting behind the thalamus on the midline.",
    whatItDoes: "Releases melatonin in darkness to set your daily sleep-wake clock.",
  },
  {
    id: "pituitary",
    name: "Pituitary Gland",
    shortName: "Pituitary",
    division: "Diencephalon",
    brodmann: "Hypophysis",
    mni: "0, +2, -26",
    bilateral: false,
    centroid: [0, 2, -26],
    whatItIs: "A pea-sized master hormone gland hanging beneath the hypothalamus.",
    whatItDoes: "Releases stress (ACTH), bonding (oxytocin), and growth hormones into your bloodstream.",
  },

  // --- WHITE MATTER (1) ---
  {
    id: "corpus_callosum",
    name: "Corpus Callosum",
    shortName: "Corpus Callosum",
    division: "White Matter",
    brodmann: "Commissural",
    mni: "0, -4, +22",
    bilateral: false,
    centroid: [0, -4, 22],
    whatItIs: "A thick arched superhighway of ~200 million nerve cables across the center.",
    whatItDoes: "Lets your left and right brain hemispheres share information instantaneously.",
  },

  // --- BRAINSTEM (3) ---
  {
    id: "midbrain_pag",
    name: "Midbrain & Periaqueductal Gray (PAG)",
    shortName: "Midbrain / PAG",
    division: "Brainstem",
    brodmann: "Mesencephalon",
    mni: "0, -26, -14",
    bilateral: false,
    centroid: [0, -26, -14],
    whatItIs: "The top segment of the brainstem beneath the thalamus.",
    whatItDoes: "Triggers freeze-or-flight defense, releases natural painkillers (PAG), and relays sound/sight.",
  },
  {
    id: "pons",
    name: "Pons (Locus Coeruleus & Raphe)",
    shortName: "Pons / LC / Raphe",
    division: "Brainstem",
    brodmann: "Metencephalon",
    mni: "0, -26, -30",
    bilateral: false,
    centroid: [0, -26, -30],
    whatItIs: "The rounded bridge in the middle of the brainstem.",
    whatItDoes: "Houses alertness (norepinephrine LC) and mood (serotonin Raphe) hubs and links to the cerebellum.",
  },
  {
    id: "medulla",
    name: "Medulla Oblongata",
    shortName: "Medulla",
    division: "Brainstem",
    brodmann: "Myelencephalon",
    mni: "0, -32, -48",
    bilateral: false,
    centroid: [0, -32, -48],
    whatItIs: "The lower stem connecting your brain to your spinal cord.",
    whatItDoes: "Keeps breathing and heart rate running, calms the body via the vagus nerve, and gates pain.",
  },

  // --- CEREBELLUM (1) ---
  {
    id: "cerebellum",
    name: "Cerebellum",
    shortName: "Cerebellum",
    division: "Cerebellum",
    brodmann: "Hindbrain",
    mni: "±24, -60, -34",
    bilateral: false,
    centroid: [0, -60, -34],
    whatItIs: "The tightly folded 'little brain' tucked under the back of the skull.",
    whatItDoes: "Fine-tunes balance, timing, smooth movement, and even helps smooth out thoughts and emotions.",
  },
];

// ============================================================================
// 4. COMPLETE CIRCUITS: EMOTIONS, CONDITIONS (DISABILITIES), SENSORY & COGNITION
// ============================================================================

const CIRCUIT_TRIGGERS: CircuitTrigger[] = [
  // ================= EMOTIONS (15) =================
  {
    id: "joy",
    label: "Joy",
    category: "Emotions",
    neonHex: "#FFE047",
    secondaryHex: "#FF9F1C",
    causeRegions: ["vta", "nacc"],
    resultRegions: ["vmpfc", "ofc", "ains", "caudate"],
    regulatorRegions: ["dacc"],
    pathwayLinks: [["vta", "nacc", "excite"], ["nacc", "vmpfc", "excite"], ["nacc", "ofc", "excite"], ["dacc", "nacc", "inhibit"]],
    simpleSummary: "The VTA fires a dopamine burst into the Nucleus Accumbens, lighting up front reward hubs so you feel warmth and happiness.",
    neurotransmitters: ["Dopamine", "Endorphins", "Serotonin"],
    sources: "Vytal & Hamann (2010); Saarimäki et al. (2016)",
  },
  {
    id: "anger",
    label: "Anger",
    category: "Emotions",
    neonHex: "#FF2A4B",
    secondaryHex: "#FF6B35",
    causeRegions: ["amygdala", "ofc"],
    resultRegions: ["hypothalamus", "midbrain_pag", "ains", "dacc"],
    regulatorRegions: ["dlpfc", "vlpfc"],
    pathwayLinks: [["amygdala", "hypothalamus", "excite"], ["hypothalamus", "midbrain_pag", "excite"], ["ofc", "dacc", "excite"], ["dlpfc", "amygdala", "inhibit"]],
    simpleSummary: "Amygdala threat and OFC frustration trigger a fight surge in the hypothalamus and PAG, while the dlPFC tries to cool it down.",
    neurotransmitters: ["Norepinephrine", "Testosterone", "Dopamine"],
    sources: "Vytal & Hamann (2010); Blair (2012)",
  },
  {
    id: "sadness",
    label: "Sadness",
    category: "Emotions",
    neonHex: "#3B82F6",
    secondaryHex: "#60A5FA",
    causeRegions: ["sgacc", "amygdala", "hippocampus"],
    resultRegions: ["ains", "vmpfc", "pcc"],
    regulatorRegions: ["pons", "dlpfc"],
    pathwayLinks: [["hippocampus", "amygdala", "excite"], ["amygdala", "sgacc", "excite"], ["sgacc", "ains", "excite"], ["dlpfc", "sgacc", "inhibit"]],
    simpleSummary: "Loss memories activate the amygdala and subgenual ACC (BA 25), creating that heavy, aching feeling in the anterior insula.",
    neurotransmitters: ["Serotonin (low)", "Norepinephrine", "Opioids"],
    sources: "Mayberg et al. (1999); Vytal & Hamann (2010)",
  },
  {
    id: "fear",
    label: "Fear",
    category: "Emotions",
    neonHex: "#A855F7",
    secondaryHex: "#E879F9",
    causeRegions: ["thalamus", "amygdala"],
    resultRegions: ["midbrain_pag", "hypothalamus", "pons", "ains", "dacc"],
    regulatorRegions: ["vmpfc", "hippocampus"],
    pathwayLinks: [["thalamus", "amygdala", "excite"], ["amygdala", "midbrain_pag", "excite"], ["amygdala", "hypothalamus", "excite"], ["vmpfc", "amygdala", "inhibit"]],
    simpleSummary: "The thalamus flashes danger straight to the amygdala, triggering instant freeze/flight (PAG) and adrenaline until vmPFC signals safety.",
    neurotransmitters: ["Epinephrine", "Norepinephrine", "Cortisol", "Glutamate"],
    sources: "LeDoux (2000); Vytal & Hamann (2010)",
  },
  {
    id: "disgust",
    label: "Disgust",
    category: "Emotions",
    neonHex: "#39FF14",
    secondaryHex: "#A3E635",
    causeRegions: ["ains", "pins"],
    resultRegions: ["putamen", "globus_pallidus", "ofc"],
    regulatorRegions: ["vlpfc"],
    pathwayLinks: [["pins", "ains", "excite"], ["ains", "putamen", "excite"], ["ains", "ofc", "excite"], ["vlpfc", "ains", "inhibit"]],
    simpleSummary: "Your insula detects something gross or toxic and fires basal ganglia recoil circuits so you pull away fast.",
    neurotransmitters: ["Serotonin", "Acetylcholine", "Dopamine"],
    sources: "Wicker et al. (2003); Chapman & Anderson (2012)",
  },
  {
    id: "surprise",
    label: "Surprise",
    category: "Emotions",
    neonHex: "#00F5FF",
    secondaryHex: "#38BDF8",
    causeRegions: ["pons", "amygdala", "dacc"],
    resultRegions: ["thalamus", "fef", "ipl", "ains"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["pons", "thalamus", "excite"], ["amygdala", "dacc", "excite"], ["dacc", "fef", "excite"]],
    simpleSummary: "An unexpected event spikes Locus Coeruleus norepinephrine and dACC, snapping your eyes (FEF) and attention right onto it.",
    neurotransmitters: ["Norepinephrine (phasic)", "Acetylcholine"],
    sources: "Saarimäki et al. (2016); Aston-Jones & Cohen (2005)",
  },
  {
    id: "love",
    label: "Love",
    category: "Emotions",
    neonHex: "#FF3CAC",
    secondaryHex: "#FF85C0",
    causeRegions: ["vta", "hypothalamus"],
    resultRegions: ["nacc", "caudate", "ains", "pituitary", "vmpfc"],
    regulatorRegions: ["amygdala"],
    pathwayLinks: [["vta", "nacc", "excite"], ["vta", "caudate", "excite"], ["hypothalamus", "pituitary", "excite"], ["vmpfc", "amygdala", "inhibit"]],
    simpleSummary: "VTA dopamine and hypothalamic oxytocin flood bonding hubs (NAcc, caudate) while quieting amygdala social fear.",
    neurotransmitters: ["Oxytocin", "Vasopressin", "Dopamine", "Endorphins"],
    sources: "Bartels & Zeki (2004); Fisher et al. (2005)",
  },
  {
    id: "calm_trust",
    label: "Calm / Trust",
    category: "Emotions",
    neonHex: "#2DD4BF",
    secondaryHex: "#5EEAD4",
    causeRegions: ["vmpfc", "bnst", "hypothalamus"],
    resultRegions: ["nacc", "pituitary", "medulla"],
    regulatorRegions: ["amygdala"],
    pathwayLinks: [["vmpfc", "amygdala", "inhibit"], ["hypothalamus", "pituitary", "excite"], ["hypothalamus", "medulla", "excite"]],
    simpleSummary: "Safety signals from vmPFC quiet the amygdala while oxytocin and the medullary vagus nerve slow your heart rate.",
    neurotransmitters: ["Oxytocin", "GABA", "Serotonin", "Acetylcholine"],
    sources: "Kosfeld et al. (2005); Porges (2007)",
  },
  {
    id: "anticipation",
    label: "Anticipation",
    category: "Emotions",
    neonHex: "#FF9F1C",
    secondaryHex: "#FDE047",
    causeRegions: ["vta", "ofc"],
    resultRegions: ["nacc", "caudate", "ains", "sma"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["vta", "nacc", "excite"], ["ofc", "caudate", "excite"], ["caudate", "sma", "excite"]],
    simpleSummary: "Your reward system fires before the reward even arrives, priming excitement (NAcc) and motor readiness (SMA).",
    neurotransmitters: ["Dopamine", "Norepinephrine", "Glutamate"],
    sources: "Knutson et al. (2001); Schultz (2016)",
  },
  {
    id: "guilt_shame",
    label: "Guilt / Shame",
    category: "Emotions",
    neonHex: "#818CF8",
    secondaryHex: "#C084FC",
    causeRegions: ["vmpfc", "ipl", "temporal_pole"],
    resultRegions: ["ains", "dacc", "sgacc", "amygdala"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["ipl", "vmpfc", "excite"], ["vmpfc", "ains", "excite"], ["vmpfc", "dacc", "excite"]],
    simpleSummary: "Social-awareness hubs (TPJ, vmPFC) judge a mistake and trigger genuine visceral sting in the insula and cingulate.",
    neurotransmitters: ["Serotonin", "Cortisol", "Norepinephrine"],
    sources: "Bastin et al. (2016); Zahn et al. (2009)",
  },
  {
    id: "empathy",
    label: "Empathy",
    category: "Emotions",
    neonHex: "#34D399",
    secondaryHex: "#6EE7B7",
    causeRegions: ["stg", "ipl", "vlpfc"],
    resultRegions: ["ains", "dacc", "vmpfc"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["stg", "ipl", "excite"], ["ipl", "ains", "excite"], ["vlpfc", "ains", "excite"], ["ains", "dacc", "excite"]],
    simpleSummary: "You read someone's voice and perspective (STG, TPJ), and your own insula and dACC echo their feeling.",
    neurotransmitters: ["Oxytocin", "Dopamine", "Serotonin"],
    sources: "Singer & Lamm (2009); Fan et al. (2011)",
  },
  {
    id: "awe",
    label: "Awe",
    category: "Emotions",
    neonHex: "#38BDF8",
    secondaryHex: "#A78BFA",
    causeRegions: ["v1", "v2_v5", "ipl"],
    resultRegions: ["ains", "nacc"],
    regulatorRegions: ["pcc", "precuneus", "vmpfc"],
    pathwayLinks: [["v1", "v2_v5", "excite"], ["v2_v5", "ipl", "excite"], ["ipl", "ains", "excite"], ["ipl", "pcc", "inhibit"]],
    simpleSummary: "Taking in something vast quiets your ego/self-talk network (PCC, vmPFC) and sparks goosebumps in the insula.",
    neurotransmitters: ["Dopamine", "Serotonin", "Oxytocin"],
    sources: "van Elk et al. (2019); Takano & Nomura (2022)",
  },
  {
    id: "grief",
    label: "Grief",
    category: "Emotions",
    neonHex: "#6366F1",
    secondaryHex: "#3B82F6",
    causeRegions: ["hippocampus", "amygdala", "sgacc"],
    resultRegions: ["dacc", "ains", "nacc", "hypothalamus"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["hippocampus", "amygdala", "excite"], ["amygdala", "dacc", "excite"], ["sgacc", "ains", "excite"], ["amygdala", "nacc", "excite"]],
    simpleSummary: "Loss triggers physical-like pain (dACC, insula) and attachment yearning (NAcc) at the exact same time.",
    neurotransmitters: ["Cortisol", "Opioid withdrawal", "Oxytocin"],
    sources: "O'Connor et al. (2008); Gündel et al. (2003)",
  },
  {
    id: "pride",
    label: "Pride",
    category: "Emotions",
    neonHex: "#F59E0B",
    secondaryHex: "#FCD34D",
    causeRegions: ["vmpfc", "pcc", "precuneus"],
    resultRegions: ["nacc", "vta", "caudate", "ofc"],
    regulatorRegions: ["ipl"],
    pathwayLinks: [["pcc", "vmpfc", "excite"], ["vmpfc", "nacc", "excite"], ["vta", "nacc", "excite"]],
    simpleSummary: "Recognizing your own achievement in midline self hubs (vmPFC, PCC) unlocks a clean reward lift in NAcc and VTA.",
    neurotransmitters: ["Dopamine", "Serotonin", "Testosterone"],
    sources: "Takahashi et al. (2008); Saarimäki et al. (2018)",
  },
  {
    id: "jealousy",
    label: "Jealousy",
    category: "Emotions",
    neonHex: "#10B981",
    secondaryHex: "#F43F5E",
    causeRegions: ["amygdala", "ofc"],
    resultRegions: ["dacc", "ains", "caudate", "hypothalamus"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["amygdala", "dacc", "excite"], ["ofc", "caudate", "excite"], ["dacc", "ains", "excite"], ["dlpfc", "amygdala", "inhibit"]],
    simpleSummary: "Perceived threat to a valued bond fires amygdala alarm and social-exclusion pain in dACC and anterior insula.",
    neurotransmitters: ["Cortisol", "Norepinephrine", "Vasopressin"],
    sources: "Takahashi et al. (2006); Sun et al. (2016)",
  },

  // ================= CONDITIONS / MENTAL DISABILITIES (12) =================
  {
    id: "adhd",
    label: "ADHD",
    category: "Conditions",
    neonHex: "#FF9F1C",
    secondaryHex: "#38BDF8",
    causeRegions: ["vta", "caudate", "putamen"],
    resultRegions: ["dlpfc", "dacc", "cerebellum"],
    regulatorRegions: ["vmpfc"],
    pathwayLinks: [["vta", "caudate", "inhibit"], ["caudate", "dlpfc", "excite"], ["dlpfc", "dacc", "excite"], ["cerebellum", "dlpfc", "excite"]],
    simpleSummary: "Lower frontostriatal dopamine/norepinephrine tone weakens dlPFC focus braking and timing (caudate, cerebellum), making attention drift toward immediate reward.",
    neurotransmitters: ["Dopamine (low tonic)", "Norepinephrine"],
    sources: "Arnsten (2009); Cortese et al. (2012); Rubia (2018)",
  },
  {
    id: "autism",
    label: "Autism (ASD)",
    category: "Conditions",
    neonHex: "#38BDF8",
    secondaryHex: "#A855F7",
    causeRegions: ["stg", "fusiform", "ipl", "amygdala"],
    resultRegions: ["vmpfc", "ains", "cerebellum"],
    regulatorRegions: ["corpus_callosum"],
    pathwayLinks: [["fusiform", "amygdala", "excite"], ["stg", "ipl", "excite"], ["ipl", "vmpfc", "excite"], ["ains", "amygdala", "excite"]],
    simpleSummary: "Atypical connectivity across social-sensory hubs (STG, fusiform, TPJ, amygdala) and long-range tracts (corpus callosum) alters sensory intensity and social cue processing.",
    neurotransmitters: ["GABA / Glutamate balance", "Serotonin", "Oxytocin"],
    sources: "Di Martino et al. (2014); Baron-Cohen et al. (2000); Müller & Fishman (2018)",
  },
  {
    id: "ptsd",
    label: "PTSD",
    category: "Conditions",
    neonHex: "#FF2A4B",
    secondaryHex: "#C084FC",
    causeRegions: ["amygdala", "hippocampus", "pons"],
    resultRegions: ["dacc", "ains", "hypothalamus"],
    regulatorRegions: ["vmpfc"],
    pathwayLinks: [["amygdala", "dacc", "excite"], ["amygdala", "hypothalamus", "excite"], ["pons", "amygdala", "excite"], ["vmpfc", "amygdala", "inhibit"]],
    simpleSummary: "An over-sensitized amygdala and impaired hippocampal context keep the threat alarm firing while the vmPFC safety brake struggles to shut it off.",
    neurotransmitters: ["Norepinephrine (high)", "Cortisol / CRH", "Low GABA"],
    sources: "Rauch et al. (2006); Pitman et al. (2012); Etkin & Wager (2007)",
  },
  {
    id: "ocd",
    label: "OCD",
    category: "Conditions",
    neonHex: "#00F5FF",
    secondaryHex: "#F43F5E",
    causeRegions: ["ofc", "dacc"],
    resultRegions: ["caudate", "globus_pallidus", "thalamus"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["ofc", "caudate", "excite"], ["caudate", "globus_pallidus", "inhibit"], ["globus_pallidus", "thalamus", "inhibit"], ["thalamus", "ofc", "excite"], ["thalamus", "dacc", "excite"]],
    simpleSummary: "A stuck Cortico-Striato-Thalamo-Cortical error loop (OFC → Caudate → Pallidum → Thalamus → dACC) keeps broadcasting 'something is wrong' even after checking.",
    neurotransmitters: ["Serotonin", "Glutamate (high)", "Dopamine"],
    sources: "Saxena & Rauch (2000); Milad & Rauch (2012); Menzies et al. (2008)",
  },
  {
    id: "schizophrenia",
    label: "Schizophrenia",
    category: "Conditions",
    neonHex: "#E879F9",
    secondaryHex: "#3B82F6",
    causeRegions: ["vta", "hippocampus", "thalamus"],
    resultRegions: ["nacc", "stg", "dlpfc"],
    regulatorRegions: ["dacc"],
    pathwayLinks: [["vta", "nacc", "excite"], ["vta", "dlpfc", "inhibit"], ["thalamus", "stg", "excite"], ["hippocampus", "nacc", "excite"]],
    simpleSummary: "Excess VTA→NAcc dopamine assigns false salience (delusions), auditory STG misfires (hallucinations), while underactive VTA→dlPFC weakens executive clarity.",
    neurotransmitters: ["Dopamine (D2 excess / PFC low)", "Glutamate (NMDA)", "GABA"],
    sources: "Howes & Kapur (2009); McCutcheon et al. (2020); Jardri et al. (2011)",
  },
  {
    id: "bipolar",
    label: "Bipolar Disorder",
    category: "Conditions",
    neonHex: "#F59E0B",
    secondaryHex: "#6366F1",
    causeRegions: ["amygdala", "nacc", "sgacc"],
    resultRegions: ["vmpfc", "ofc", "hippocampus"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["nacc", "ofc", "excite"], ["amygdala", "sgacc", "excite"], ["vmpfc", "amygdala", "inhibit"], ["dlpfc", "nacc", "inhibit"]],
    simpleSummary: "Unstable push-pull between hyper-reactive reward/emotion hubs (NAcc, amygdala, sgACC) and prefrontal mood regulators (vmPFC, OFC) drives swings between mania and depression.",
    neurotransmitters: ["Dopamine", "Serotonin", "Norepinephrine", "Glutamate"],
    sources: "Phillips & Swartz (2014); Strakowski et al. (2012)",
  },
  {
    id: "dyslexia",
    label: "Dyslexia",
    category: "Conditions",
    neonHex: "#22D3EE",
    secondaryHex: "#FACC15",
    causeRegions: ["fusiform", "ipl", "stg"],
    resultRegions: ["vlpfc"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["fusiform", "ipl", "excite"], ["stg", "ipl", "excite"], ["ipl", "vlpfc", "excite"]],
    simpleSummary: "Reduced synchrony between the Visual Word Form Area (fusiform), sound-to-letter mapping (IPL/STG), and Broca's area (vlPFC) slows decoding written words.",
    neurotransmitters: ["Glutamate", "Dopamine", "Acetylcholine"],
    sources: "Shaywitz & Shaywitz (2005); Richlan et al. (2011); Dehaene (2009)",
  },
  {
    id: "alzheimers",
    label: "Alzheimer's",
    category: "Conditions",
    neonHex: "#60A5FA",
    secondaryHex: "#F472B6",
    causeRegions: ["parahippocampal", "hippocampus", "bnst"],
    resultRegions: ["pcc", "precuneus", "ipl", "mtg"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["parahippocampal", "hippocampus", "inhibit"], ["hippocampus", "pcc", "inhibit"], ["bnst", "hippocampus", "inhibit"], ["pcc", "precuneus", "inhibit"]],
    simpleSummary: "Early tau and acetylcholine loss hit entorhinal/hippocampal memory gateways first, then spread through the Default Mode Network (PCC, precuneus) and association cortex.",
    neurotransmitters: ["Acetylcholine (severe loss)", "Glutamate", "Amyloid / Tau"],
    sources: "Braak & Braak (1991); Buckner et al. (2005); Jack et al. (2018)",
  },
  {
    id: "parkinsons",
    label: "Parkinson's",
    category: "Conditions",
    neonHex: "#FACC15",
    secondaryHex: "#FF5733",
    causeRegions: ["substantia_nigra"],
    resultRegions: ["putamen", "caudate", "globus_pallidus", "thalamus", "m1", "sma"],
    regulatorRegions: ["cerebellum"],
    pathwayLinks: [["substantia_nigra", "putamen", "inhibit"], ["putamen", "globus_pallidus", "excite"], ["globus_pallidus", "thalamus", "inhibit"], ["thalamus", "m1", "inhibit"], ["thalamus", "sma", "inhibit"]],
    simpleSummary: "Loss of dopamine neurons in the Substantia Nigra over-activates the Globus Pallidus brake on the thalamus, starving M1/SMA of smooth movement drive.",
    neurotransmitters: ["Dopamine (loss in SNc)", "GABA (excess inhibition)", "Acetylcholine"],
    sources: "DeLong & Wichmann (2007); Kalia & Lang (2015)",
  },
  {
    id: "epilepsy",
    label: "Epilepsy (TLE)",
    category: "Conditions",
    neonHex: "#FF1E56",
    secondaryHex: "#FFE047",
    causeRegions: ["hippocampus", "amygdala", "parahippocampal"],
    resultRegions: ["temporal_pole", "thalamus", "stg"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["hippocampus", "amygdala", "excite"], ["hippocampus", "parahippocampal", "excite"], ["amygdala", "temporal_pole", "excite"], ["hippocampus", "thalamus", "excite"]],
    simpleSummary: "Runaway synchronized electrical firing starts in the hippocampus/amygdala (excess glutamate, weak GABA braking) and spreads to temporal cortex and thalamus.",
    neurotransmitters: ["Excess Glutamate", "Reduced GABA"],
    sources: "Engel (2001); Blumenfeld (2012); Bernhardt et al. (2015)",
  },
  {
    id: "anxiety",
    label: "Anxiety",
    category: "Conditions",
    alsoIn: ["Emotions"],
    neonHex: "#C084FC",
    secondaryHex: "#F472B6",
    causeRegions: ["amygdala", "bnst", "pons"],
    resultRegions: ["ains", "dacc", "hypothalamus"],
    regulatorRegions: ["dlpfc", "vmpfc"],
    pathwayLinks: [["amygdala", "bnst", "excite"], ["bnst", "hypothalamus", "excite"], ["pons", "ains", "excite"], ["dlpfc", "amygdala", "inhibit"]],
    simpleSummary: "BNST and amygdala stay locked on uncertain future threats, flooding the insula with dread and tension while fatiguing dlPFC control.",
    neurotransmitters: ["Cortisol / CRH", "Norepinephrine", "Low GABA"],
    sources: "Grupe & Nitschke (2013); Shackman & Fox (2016)",
  },
  {
    id: "depression",
    label: "Depression",
    category: "Conditions",
    neonHex: "#4F46E5",
    secondaryHex: "#7C3AED",
    causeRegions: ["sgacc", "amygdala", "pons"],
    resultRegions: ["nacc", "hippocampus", "ains"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["amygdala", "sgacc", "excite"], ["sgacc", "nacc", "inhibit"], ["sgacc", "ains", "excite"], ["dlpfc", "sgacc", "inhibit"]],
    simpleSummary: "Overactive sgACC (BA 25) and amygdala dampen Nucleus Accumbens reward (anhedonia) while dlPFC executive energy runs low.",
    neurotransmitters: ["Serotonin", "Norepinephrine", "Dopamine", "Low BDNF"],
    sources: "Mayberg et al. (2005); Price & Drevets (2010)",
  },

  // ================= SENSORY & PAIN CIRCUITS (6) =================
  {
    id: "pain",
    label: "Pain",
    category: "Sensory & Pain",
    neonHex: "#FF1E56",
    secondaryHex: "#FFAC41",
    causeRegions: ["thalamus", "pins", "s1"],
    resultRegions: ["ains", "dacc", "amygdala"],
    regulatorRegions: ["midbrain_pag", "medulla", "dlpfc"],
    pathwayLinks: [["thalamus", "s1", "excite"], ["thalamus", "pins", "excite"], ["pins", "ains", "excite"], ["thalamus", "dacc", "excite"], ["midbrain_pag", "medulla", "inhibit"]],
    simpleSummary: "Thalamus sends injury signals to S1/pINS (where & how sharp) and aINS/dACC (how awful it feels), while PAG→Medulla releases natural opioids to turn pain down.",
    neurotransmitters: ["Substance P", "Glutamate", "Endorphins", "GABA"],
    sources: "Wager et al. (2013) NPS; Tracey & Mantyh (2007)",
  },
  {
    id: "visual",
    label: "Visual (Sight)",
    category: "Sensory & Pain",
    neonHex: "#00F0FF",
    secondaryHex: "#818CF8",
    causeRegions: ["thalamus", "v1"],
    resultRegions: ["v2_v5", "fusiform", "itg", "spl"],
    regulatorRegions: ["fef"],
    pathwayLinks: [["thalamus", "v1", "excite"], ["v1", "v2_v5", "excite"], ["v2_v5", "fusiform", "excite"], ["v2_v5", "spl", "excite"]],
    simpleSummary: "Thalamus (LGN) sends eye input to V1 at the back of your head, then splits into 'what is it' (ITG/Fusiform) and 'where is it' (SPL).",
    neurotransmitters: ["Glutamate", "Acetylcholine", "GABA"],
    sources: "Goodale & Milner (1992); Wandell et al. (2007)",
  },
  {
    id: "hearing",
    label: "Hearing / Sound",
    category: "Sensory & Pain",
    neonHex: "#22D3EE",
    secondaryHex: "#34D399",
    causeRegions: ["medulla", "pons", "midbrain_pag", "thalamus"],
    resultRegions: ["stg", "mtg", "ipl"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["medulla", "pons", "excite"], ["pons", "midbrain_pag", "excite"], ["midbrain_pag", "thalamus", "excite"], ["thalamus", "stg", "excite"]],
    simpleSummary: "Sound climbs from brainstem cochlear hubs through the midbrain and thalamus up to A1/STG above your ears to become music and speech.",
    neurotransmitters: ["Glutamate", "GABA", "Acetylcholine"],
    sources: "Hickok & Poeppel (2007); Rauschecker & Scott (2009)",
  },
  {
    id: "touch",
    label: "Touch",
    category: "Sensory & Pain",
    neonHex: "#38BDF8",
    secondaryHex: "#F472B6",
    causeRegions: ["medulla", "pons", "thalamus"],
    resultRegions: ["s1", "pins", "spl"],
    regulatorRegions: ["dlpfc"],
    pathwayLinks: [["medulla", "pons", "excite"], ["pons", "thalamus", "excite"], ["thalamus", "s1", "excite"], ["s1", "spl", "excite"]],
    simpleSummary: "Touch travels up the brainstem to the thalamus and lands on your S1 body map so you instantly feel texture, pressure, and location.",
    neurotransmitters: ["Glutamate", "GABA", "Serotonin"],
    sources: "Kaas (2004); Penfield & Boldrey (1937)",
  },
  {
    id: "smell",
    label: "Smell",
    category: "Sensory & Pain",
    neonHex: "#A3E635",
    secondaryHex: "#2DD4BF",
    causeRegions: ["olfactory", "temporal_pole"],
    resultRegions: ["amygdala", "ofc", "hippocampus"],
    regulatorRegions: ["vmpfc"],
    pathwayLinks: [["olfactory", "temporal_pole", "excite"], ["temporal_pole", "amygdala", "excite"], ["temporal_pole", "ofc", "excite"], ["temporal_pole", "hippocampus", "excite"]],
    simpleSummary: "Unlike every other sense, smell skips the thalamus—going straight from the olfactory bulb into emotion (amygdala) and memory (hippocampus).",
    neurotransmitters: ["Glutamate", "Dopamine", "GABA"],
    sources: "Gottfried (2010); Shepherd (2006)",
  },
  {
    id: "taste",
    label: "Taste",
    category: "Sensory & Pain",
    neonHex: "#FB923C",
    secondaryHex: "#F43F5E",
    causeRegions: ["medulla", "thalamus"],
    resultRegions: ["pins", "ains", "ofc", "amygdala"],
    regulatorRegions: ["vmpfc"],
    pathwayLinks: [["medulla", "thalamus", "excite"], ["thalamus", "pins", "excite"], ["pins", "ains", "excite"], ["ains", "ofc", "excite"]],
    simpleSummary: "Taste buds signal the medulla and thalamus to the insula (sweet/salty/bitter) and OFC (whether you actually enjoy the flavor).",
    neurotransmitters: ["Glutamate", "Serotonin", "Dopamine"],
    sources: "Small (2012); Rolls (2015)",
  },

  // ================= COGNITION & MOTOR (5) =================
  {
    id: "deep_focus",
    label: "Deep Focus / Flow",
    category: "Cognition",
    neonHex: "#00E5FF",
    secondaryHex: "#3B82F6",
    causeRegions: ["dlpfc", "pons", "dacc"],
    resultRegions: ["spl", "fef", "caudate", "cerebellum"],
    regulatorRegions: ["vmpfc", "pcc"],
    pathwayLinks: [["pons", "dlpfc", "excite"], ["dlpfc", "spl", "excite"], ["dlpfc", "caudate", "excite"], ["dlpfc", "vmpfc", "inhibit"]],
    simpleSummary: "dlPFC and optimal norepinephrine lock attention (SPL, FEF) onto one task while actively quieting self-conscious daydreaming (vmPFC, PCC).",
    neurotransmitters: ["Dopamine", "Norepinephrine (optimal)", "Acetylcholine"],
    sources: "Ulrich et al. (2014); Corbetta & Shulman (2002)",
  },
  {
    id: "acute_stress",
    label: "Acute Stress",
    category: "Cognition",
    alsoIn: ["Conditions"],
    neonHex: "#FF5733",
    secondaryHex: "#FFBD33",
    causeRegions: ["amygdala", "hypothalamus", "pons"],
    resultRegions: ["pituitary", "ains", "dacc", "midbrain_pag"],
    regulatorRegions: ["dlpfc", "hippocampus"],
    pathwayLinks: [["amygdala", "hypothalamus", "excite"], ["hypothalamus", "pituitary", "excite"], ["pons", "dlpfc", "inhibit"], ["hypothalamus", "midbrain_pag", "excite"]],
    simpleSummary: "Amygdala and hypothalamus fire the cortisol/adrenaline alarm, temporarily taking slow dlPFC logic offline so fast survival reflexes take over.",
    neurotransmitters: ["Cortisol", "CRH", "Epinephrine", "Norepinephrine"],
    sources: "Arnsten (2009); Hermans et al. (2014)",
  },
  {
    id: "motor",
    label: "Motor / Movement",
    category: "Cognition",
    neonHex: "#FACC15",
    secondaryHex: "#38BDF8",
    causeRegions: ["sma", "m1"],
    resultRegions: ["pons", "medulla", "putamen", "thalamus"],
    regulatorRegions: ["cerebellum", "globus_pallidus", "substantia_nigra"],
    pathwayLinks: [["sma", "m1", "excite"], ["m1", "pons", "excite"], ["pons", "medulla", "excite"], ["cerebellum", "thalamus", "excite"], ["globus_pallidus", "thalamus", "inhibit"]],
    simpleSummary: "SMA plans and M1 fires commands down to your body, while basal ganglia gate unwanted motion and the cerebellum perfects timing.",
    neurotransmitters: ["Dopamine", "Acetylcholine", "Glutamate", "GABA"],
    sources: "Alexander & Crutcher (1990); Diedrichsen et al. (2019)",
  },
  {
    id: "language",
    label: "Language & Speech",
    category: "Cognition",
    neonHex: "#E879F9",
    secondaryHex: "#38BDF8",
    causeRegions: ["stg", "mtg", "ipl"],
    resultRegions: ["vlpfc", "m1"],
    regulatorRegions: ["cerebellum", "caudate"],
    pathwayLinks: [["stg", "ipl", "excite"], ["mtg", "vlpfc", "excite"], ["ipl", "vlpfc", "excite"], ["vlpfc", "m1", "excite"]],
    simpleSummary: "Wernicke's area (STG) and MTG unpack word meaning, pass it forward to Broca's area (vlPFC) for grammar, and fire M1 to speak.",
    neurotransmitters: ["Glutamate", "Dopamine", "Acetylcholine"],
    sources: "Hickok & Poeppel (2007); Fedorenko et al. (2024)",
  },
  {
    id: "memory",
    label: "Memory",
    category: "Cognition",
    neonHex: "#60A5FA",
    secondaryHex: "#A78BFA",
    causeRegions: ["parahippocampal", "hippocampus"],
    resultRegions: ["fornix", "mammillary", "thalamus", "pcc"],
    regulatorRegions: ["dlpfc", "vmpfc"],
    pathwayLinks: [["parahippocampal", "hippocampus", "excite"], ["hippocampus", "fornix", "excite"], ["fornix", "mammillary", "excite"], ["mammillary", "thalamus", "excite"], ["thalamus", "pcc", "excite"]],
    simpleSummary: "New experiences enter the hippocampus and loop around the Papez circuit (Fornix → Mammillary → Thalamus → PCC) to lock into long-term memory.",
    neurotransmitters: ["Acetylcholine", "Glutamate (NMDA)", "Norepinephrine"],
    sources: "Squire et al. (2004); Eichenbaum (2017)",
  },
];

const CATEGORIES: Array<"Emotions" | "Conditions" | "Sensory & Pain" | "Cognition" | "All"> = [
  "Emotions",
  "Conditions",
  "Sensory & Pain",
  "Cognition",
  "All",
];

// ============================================================================
// 5. GEOMETRY DECODER, COLOR & 3D PROJECTION HELPERS
// ============================================================================

function decodeAllRegions(): DecodedRegion[] {
  return BRAIN_REGIONS.map((meta) => {
    const raw = BLENDER_MESH_DATA[meta.id];
    const verts: Vec3[] = [];
    const outlineEdges: Array<[number, number]> = [];
    const innerEdges: Array<[number, number]> = [];

    if (raw) {
      for (let i = 0; i < raw.v.length; i += 3) {
        verts.push([raw.v[i] / 1000, raw.v[i + 1] / 1000, raw.v[i + 2] / 1000]);
      }
      for (let i = 0; i < raw.o.length; i += 2) {
        outlineEdges.push([raw.o[i], raw.o[i + 1]]);
      }
      for (let i = 0; i < raw.e.length; i += 2) {
        innerEdges.push([raw.e[i], raw.e[i + 1]]);
      }
    }

    const [cx, cy, cz] = meta.centroid;
    const centroids3D: Vec3[] = meta.bilateral
      ? [mniToScene(-cx, cy, cz), mniToScene(cx, cy, cz)]
      : [mniToScene(cx, cy, cz)];

    const isDeep =
      meta.division !== "Frontal Lobe" &&
      meta.division !== "Parietal Lobe" &&
      meta.division !== "Temporal Lobe" &&
      meta.division !== "Occipital Lobe";

    return { meta, verts, outlineEdges, innerEdges, centroids3D, isDeep };
  });
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbaStr(r: number, g: number, b: number, a: number): string {
  return "rgba(" + r + ", " + g + ", " + b + ", " + a.toFixed(3) + ")";
}

const MIN_BRAIN_ZOOM = 0.055; // 10 times farther out than before
const MAX_BRAIN_ZOOM = 32;
function clampBrainZoom(z: number): number {
  return Math.max(MIN_BRAIN_ZOOM, Math.min(MAX_BRAIN_ZOOM, z));
}

function projectPoint(
  p: Vec3,
  cosY: number,
  sinY: number,
  cosX: number,
  sinX: number,
  cx: number,
  cy: number,
  fov: number,
  camDist: number
): [number, number, number] {
  const x1 = p[0] * cosY + p[2] * sinY;
  const z1 = -p[0] * sinY + p[2] * cosY;
  const y2 = p[1] * cosX - z1 * sinX;
  const z2 = p[1] * sinX + z1 * cosX;

  if (camDist < 4.25 && camDist - z2 < 0.02) return [-10000, -10000, z2];
  const denom = camDist < 4.25 ? Math.max(0.02, camDist - z2) : Math.max(0.4, camDist - z2);
  const scale = fov / denom;
  return [cx + x1 * scale, cy - y2 * scale, z2];
}

function evalQuadBezier3D(p0: Vec3, p1: Vec3, p2: Vec3, t: number): Vec3 {
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    u * u * p0[2] + 2 * u * t * p1[2] + t * t * p2[2],
  ];
}

function computeStageGlow(
  elapsedMs: number,
  delayMs: number,
  holdMode: boolean,
  totalDurationMs: number
): number {
  const local = elapsedMs - delayMs;
  if (local <= 0) return 0;

  if (holdMode) {
    const attack = Math.min(1, local / 420);
    const breath =
      0.64 + 0.36 * Math.sin((local / 1000) * Math.PI * 1.05 - Math.PI * 0.5);
    return attack * breath;
  }

  const stageDur = Math.max(1200, totalDurationMs - delayMs * 0.5);
  if (local >= stageDur) return 0;

  const tNorm = local / stageDur;
  const attack = Math.min(1, local / 350);
  const decay =
    tNorm > 0.62 ? Math.cos(((tNorm - 0.62) / 0.38) * (Math.PI / 2)) : 1;
  const breathWave =
    0.52 + 0.48 * Math.sin(tNorm * Math.PI * 5.0 - Math.PI * 0.5);
  return Math.max(0, attack * decay * breathWave);
}

// ============================================================================
// 6. MAIN INTERACTIVE 3D WIREFRAME BRAIN COMPONENT
// ============================================================================

const PULSE_DURATION_MS = 5800;
const RESULT_DELAY_MS = 420;
const REGULATOR_DELAY_MS = 760;

export default function InteractiveBrainCanvas() {
  const theme = useGrokTheme();

  const regions = useMemo<DecodedRegion[]>(() => decodeAllRegions(), []);
  const regionMap = useMemo<Map<string, BrainRegionMeta>>(() => {
    const m = new Map<string, BrainRegionMeta>();
    for (const r of BRAIN_REGIONS) m.set(r.id, r);
    return m;
  }, []);

  const centroidMap = useMemo<Map<string, Vec3[]>>(() => {
    const m = new Map<string, Vec3[]>();
    for (const r of regions) m.set(r.meta.id, r.centroids3D);
    return m;
  }, [regions]);

  // UI State
  const [activeCategory, setActiveCategory] = useState<
    "Emotions" | "Conditions" | "Sensory & Pain" | "Cognition" | "All"
  >("Emotions");
  const [activeTrigger, setActiveTrigger] = useState<CircuitTrigger | null>(null);
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [hoveredRegionId, setHoveredRegionId] = useState<string | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [holdGlow, setHoldGlow] = useState<boolean>(false);
  const [autoOrbit, setAutoOrbit] = useState<boolean>(true);
  const [showAtlas, setShowAtlas] = useState<boolean>(false);
  const [showMoreDetails, setShowMoreDetails] = useState<boolean>(false);
  const [phoneCardOpen, setPhoneCardOpen] = useState<boolean>(false);

  // Refs for locked 60fps loop
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraRef = useRef<{
    yaw: number;
    pitch: number;
    targetYaw: number;
    targetPitch: number;
    zoom: number;
    targetZoom: number;
  }>({
    yaw: -0.62,
    pitch: 0.14,
    targetYaw: -0.62,
    targetPitch: 0.14,
    zoom: 1.04,
    targetZoom: 1.04,
  });

  const dragRef = useRef<{
    dragging: boolean;
    moved: boolean;
    lastX: number;
    lastY: number;
    downX: number;
    downY: number;
  }>({
    dragging: false,
    moved: false,
    lastX: 0,
    lastY: 0,
    downX: 0,
    downY: 0,
  });

  const pulseRef = useRef<{
    trigger: CircuitTrigger | null;
    startTime: number;
  }>({
    trigger: null,
    startTime: 0,
  });

  const stateMirrorRef = useRef<{
    holdGlow: boolean;
    autoOrbit: boolean;
    selectedRegionId: string | null;
    hoveredRegionId: string | null;
  }>({
    holdGlow: false,
    autoOrbit: true,
    selectedRegionId: null,
    hoveredRegionId: null,
  });

  const projectedCentroidsRef = useRef<
    Array<{ id: string; x: number; y: number; z: number }>
  >([]);

  useEffect(() => {
    stateMirrorRef.current.holdGlow = holdGlow;
    stateMirrorRef.current.autoOrbit = autoOrbit;
    stateMirrorRef.current.selectedRegionId = selectedRegionId;
    stateMirrorRef.current.hoveredRegionId = hoveredRegionId;
  }, [holdGlow, autoOrbit, selectedRegionId, hoveredRegionId]);

  const handleTriggerClick = useCallback((trigger: CircuitTrigger) => {
    setActiveTrigger(trigger);
    setSelectedRegionId(null);
    setShowMoreDetails(false);
    pulseRef.current = {
      trigger,
      startTime: performance.now(),
    };
  }, []);

  const handleResetView = useCallback(() => {
    cameraRef.current.targetYaw = -0.62;
    cameraRef.current.targetPitch = 0.14;
    cameraRef.current.targetZoom = 1.04;
  }, []);

  const handleClear = useCallback(() => {
    setActiveTrigger(null);
    setSelectedRegionId(null);
    pulseRef.current = { trigger: null, startTime: 0 };
  }, []);

  // Native wheel, trackpad pinch and Safari gesture blocking
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: globalThis.WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1;
      const delta = Math.max(-400, Math.min(400, e.deltaY * unit));
      const far = cameraRef.current.targetZoom < 0.55 || (delta > 0 && cameraRef.current.targetZoom <= 0.55);
      const speed = (e.ctrlKey ? 0.01 : 0.0016) * (far ? 1.8 : 1);
      const current = cameraRef.current.targetZoom;
      let next = current * Math.exp(-delta * speed);
      if (far && delta < 0 && next > 0.55) next = 0.55;
      cameraRef.current.targetZoom = clampBrainZoom(next);
    };
    const block = (e: Event) => {
      if (e.cancelable) e.preventDefault();
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("touchmove", block, { passive: false });
    const gestures = ["gesturestart", "gesturechange", "gestureend"];
    for (const g of gestures) canvas.addEventListener(g, block, { passive: false });
    return () => {
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("touchmove", block);
      for (const g of gestures) canvas.removeEventListener(g, block);
    };
  }, []);

  // Main 60FPS Transparent Wireframe + Causal Circuit Animation Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let glReady = false;
    let disposed = false;
    let glBrain: Awaited<ReturnType<typeof createBrainRenderer>> | null = null;
    createBrainRenderer(canvas, BRAIN_REGIONS.map((r) => r.id))
      .then((g) => {
        if (disposed) return;
        glBrain = g;
        glReady = true;
      })
      .catch((err) => console.error("Brain renderer failed", err));

    let rafId = 0;
    let lastTime = performance.now();
    let smoothDim = 0; // Smoothly fades non-participating regions when a circuit/region is active

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;



      // Pure plain black background

      // Smooth camera damping + optional slow auto-orbit
      const cam = cameraRef.current;
      if (stateMirrorRef.current.autoOrbit && !dragRef.current.dragging) {
        cam.targetYaw += dt * 0.14;
      }
      cam.yaw += (cam.targetYaw - cam.yaw) * Math.min(1, dt * 10);
      cam.pitch += (cam.targetPitch - cam.pitch) * Math.min(1, dt * 10);
      const zoomRate = pointersRef.current.size >= 2 ? 24 : 12;
      cam.zoom = cam.zoom * Math.pow(cam.targetZoom / cam.zoom, 1 - Math.exp(-dt * zoomRate));
      if (Math.abs(cam.targetZoom - cam.zoom) < 0.0001) cam.zoom = cam.targetZoom;

      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosX = Math.cos(cam.pitch);
      const sinX = Math.sin(cam.pitch);

      const width = canvas.clientWidth || window.innerWidth;
      const height = canvas.clientHeight || window.innerHeight;
      const cx = width * 0.5;
      const cy = height * 0.455;
      const minDim = Math.min(width, height * 0.85);
      const fov = minDim * 1.52 * Math.min(Math.max(cam.zoom, 0.55), 1.04);
      const camDist = cam.zoom > 1.04 ? (4.25 * 1.04) / cam.zoom : cam.zoom < 0.55 ? (4.25 * 0.55) / cam.zoom : 4.25;

      // Compute staggered Cause -> Result -> Regulator breathing glow
      const activeP = pulseRef.current.trigger;
      const elapsed = activeP ? now - pulseRef.current.startTime : 0;
      const hold = stateMirrorRef.current.holdGlow;

      const causeGlow = activeP
        ? computeStageGlow(elapsed, 0, hold, PULSE_DURATION_MS)
        : 0;
      const resultGlow = activeP
        ? computeStageGlow(elapsed, RESULT_DELAY_MS, hold, PULSE_DURATION_MS)
        : 0;
      const regGlow = activeP
        ? computeStageGlow(elapsed, REGULATOR_DELAY_MS, hold, PULSE_DURATION_MS)
        : 0;
      const anyGlow = Math.max(causeGlow, resultGlow, regGlow);

      const selId = stateMirrorRef.current.selectedRegionId;
      const hovId = stateMirrorRef.current.hoveredRegionId;

      // Smoothly dim non-participating regions while a circuit or region is active (like Folded Mind / NeuroMap)
      const targetDim = anyGlow > 0.04 || selId !== null ? 1 : 0;
      smoothDim += (targetDim - smoothDim) * Math.min(1, dt * 6.5);
      const nonActiveMul = 1 - smoothDim * 0.72; // fades down to 28% so active circuits pop dramatically

      const causeSet = activeP ? new Set<string>(activeP.causeRegions) : null;
      const resultSet = activeP ? new Set<string>(activeP.resultRegions) : null;
      const regSet = activeP ? new Set<string>(activeP.regulatorRegions) : null;

      const causeRgb: [number, number, number] = activeP
        ? hexToRgb(activeP.neonHex)
        : [0, 240, 255];
      const resultRgb: [number, number, number] = activeP
        ? hexToRgb(activeP.secondaryHex)
        : [96, 165, 250];
      const regRgb: [number, number, number] = [176, 232, 255];

      const nextCentroids: Array<{ id: string; x: number; y: number; z: number }> = [];

      interface GlowRegionBatch {
        proj: Array<[number, number, number]>;
        outEdges: Array<[number, number]>;
        inEdges: Array<[number, number]>;
        rgb: [number, number, number];
        hex: string;
        strength: number;
      }
      const glowBatches: GlowRegionBatch[] = [];


      // PASS 1: Project all 45 Blender+MRI regions & draw crisp transparent wireframe
      for (let rIdx = 0; rIdx < regions.length; rIdx++) {
        const reg = regions[rIdx];
        const id = reg.meta.id;

        // Project centroids for hover/click picking
        for (let c = 0; c < reg.centroids3D.length; c++) {
          const [px, py, pz] = projectPoint(
            reg.centroids3D[c],
            cosY,
            sinY,
            cosX,
            sinX,
            cx,
            cy,
            fov,
            camDist
          );
          nextCentroids.push({ id, x: px, y: py, z: pz });
        }

      }

      projectedCentroidsRef.current = nextCentroids;
      if (glReady && glBrain) {
        glBrain.render({
          dt,
          yaw: cam.yaw,
          pitch: cam.pitch,
          zoom: cam.zoom,
          causeSet,
          resultSet,
          regSet,
          causeGlow,
          resultGlow,
          regGlow,
          selId,
          hovId,
          nonActiveMul,
          causeRgb,
          resultRgb,
          activeP,
          elapsed,
          centroidMap,
          regionIds: BRAIN_REGIONS.map((r) => r.id),
        });
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => { disposed = true; window.cancelAnimationFrame(rafId); };
  }, [regions, centroidMap]);

  // Pointer picking & 360° orbit
  const pickNearestRegion = useCallback((clientX: number, clientY: number): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    let bestId: string | null = null;
    let bestScore = Infinity;
    const threshold = 30;

    const list = projectedCentroidsRef.current;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const dist = Math.hypot(c.x - x, c.y - y);
      if (dist < threshold) {
        const score = dist - c.z * 4;
        if (score < bestScore) {
          bestScore = score;
          bestId = c.id;
        }
      }
    }
    return bestId;
  }, []);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; zoom: number } | null>(null);

  const beginPinch = () => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length >= 2) {
      pinchRef.current = {
        dist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
        zoom: cameraRef.current.targetZoom,
      };
      dragRef.current.moved = true;
    } else {
      pinchRef.current = null;
    }
  };

  const handlePointerDown = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pointers = pointersRef.current;
    if (e.isPrimary) {
      pointers.clear();
      pinchRef.current = null;
    }
    if (pointers.size === 0) {
      dragRef.current = {
        dragging: true,
        moved: false,
        lastX: e.clientX,
        lastY: e.clientY,
        downX: e.clientX,
        downY: e.clientY,
      };
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragRef.current.dragging = true;
    if (pointers.size >= 2) {
      beginPinch();
      setHoveredRegionId(null);
    }
  }, []);

  const handlePointerMove = useCallback(
    (e: PointerEvent<HTMLCanvasElement>) => {
      const pointers = pointersRef.current;
      if (pointers.has(e.pointerId)) {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (pointers.size >= 2) {
        const pts = Array.from(pointers.values());
        const d = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
        if (!pinchRef.current) beginPinch();
        const pinch = pinchRef.current!;
        const ratio = d / pinch.dist;
        let raw = pinch.zoom * ratio;
        if (ratio < 1 && raw < 0.55) {
          raw = pinch.zoom >= 0.55 ? 0.55 * Math.pow(raw / 0.55, 2) : pinch.zoom * ratio * ratio;
        }
        cameraRef.current.targetZoom = clampBrainZoom(raw);
        // Rebase at the limits so reversing the pinch immediately reverses the zoom.
        if (raw !== cameraRef.current.targetZoom) beginPinch();
        dragRef.current.moved = true;
        return;
      }
      if (dragRef.current.dragging && pointers.has(e.pointerId)) {
        const dx = e.clientX - dragRef.current.lastX;
        const dy = e.clientY - dragRef.current.lastY;
        dragRef.current.lastX = e.clientX;
        dragRef.current.lastY = e.clientY;
        if (
          Math.hypot(
            e.clientX - dragRef.current.downX,
            e.clientY - dragRef.current.downY
          ) > 4
        ) {
          dragRef.current.moved = true;
        }
        cameraRef.current.targetYaw += dx * 0.0075;
        cameraRef.current.targetPitch = Math.max(
          -1.35,
          Math.min(1.35, cameraRef.current.targetPitch + dy * 0.0075)
        );
        return;
      }
      if (e.pointerType === "touch") return;

      const hit = pickNearestRegion(e.clientX, e.clientY);
      setHoveredRegionId(hit);
      if (hit) {
        setHoverPos({ x: e.clientX, y: e.clientY });
      }
    },
    [pickNearestRegion]
  );

  const releasePointer = (e: PointerEvent<HTMLCanvasElement>) => {
    const pointers = pointersRef.current;
    pointers.delete(e.pointerId);
    if (pointers.size >= 2) {
      beginPinch();
    } else {
      pinchRef.current = null;
      if (pointers.size === 1) {
        const rest = Array.from(pointers.values())[0];
        dragRef.current.lastX = rest.x;
        dragRef.current.lastY = rest.y;
        dragRef.current.dragging = true;
      } else {
        dragRef.current.dragging = false;
      }
    }
  };

  const handlePointerUp = useCallback(
    (e: PointerEvent<HTMLCanvasElement>) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      const wasMoved = dragRef.current.moved;
      releasePointer(e);
      if (!wasMoved) {
        const hit = pickNearestRegion(e.clientX, e.clientY);
        if (hit) {
          setSelectedRegionId(hit);
        }
      }
    },
    [pickNearestRegion]
  );

  const handlePointerCancel = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    dragRef.current.moved = true;
    releasePointer(e);
  };

  const visibleTriggers = useMemo<CircuitTrigger[]>(() => {
    if (activeCategory === "All") return CIRCUIT_TRIGGERS;
    return CIRCUIT_TRIGGERS.filter(
      (t) =>
        t.category === activeCategory ||
        (t.alsoIn !== undefined && t.alsoIn.includes(activeCategory))
    );
  }, [activeCategory]);

  const regionsByDivision = useMemo<
    Array<{ division: Division; regions: BrainRegionMeta[] }>
  >(() => {
    const map = new Map<Division, BrainRegionMeta[]>();
    for (const r of BRAIN_REGIONS) {
      const arr = map.get(r.division) || [];
      arr.push(r);
      map.set(r.division, arr);
    }
    return Array.from(map.entries()).map(([division, list]) => ({
      division,
      regions: list,
    }));
  }, []);

  const selectedRegion = selectedRegionId
    ? regionMap.get(selectedRegionId) || null
    : null;
  const hoveredRegion = hoveredRegionId
    ? regionMap.get(hoveredRegionId) || null
    : null;

  // Keep hover tooltip cleanly inside viewport bounds
  const tooltipLeft = Math.max(8, Math.min(
    (typeof window !== "undefined" ? window.innerWidth : 1000) - 270,
    hoverPos.x + 16
  ));
  const tooltipTop = Math.max(12, Math.min(
    hoverPos.y - 18 - (document.getElementById("brain-root")?.getBoundingClientRect().top || 0),
    (window.innerHeight - (document.getElementById("brain-root")?.getBoundingClientRect().top || 0)) - 150
  ));

  const rootStyle: CSSProperties = {
    position: "relative",
    width: "100%",
    height: "100%",
    backgroundColor: "#000000",
    color: "#EDF2FA",
    overflow: "hidden",
    fontFamily: theme.font.family,
    userSelect: "none",
  };

  const pillBtn = (active = false): CSSProperties => ({
    background: active ? "rgba(0, 240, 255, 0.14)" : "rgba(10, 12, 16, 0.72)",
    border: active
      ? "1px solid rgba(0, 240, 255, 0.55)"
      : "1px solid rgba(255, 255, 255, 0.14)",
    color: active ? "#7CF7FF" : "rgba(232, 238, 247, 0.8)",
    borderRadius: "6px",
    padding: "4px 9px",
    fontSize: "11px",
    fontWeight: 500,
    cursor: "pointer",
    backdropFilter: "blur(8px)",
  });

  return (
    <div className="brain-root" style={rootStyle}>
      {/* Full-Viewport 3D Wireframe Canvas */}
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handlePointerCancel}
        onPointerLeave={() => {
          if (pointersRef.current.size === 0) dragRef.current.dragging = false;
          setHoveredRegionId(null);
        }}
        onDoubleClick={handleResetView}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          display: "block",
          cursor: dragRef.current.dragging
            ? "grabbing"
            : hoveredRegion
              ? "pointer"
              : "grab",
          touchAction: "none",
        }}
      />

      {/* Minimal Top-Left Controls */}
      <div className="brain-controls"
        style={{
          position: "absolute",
          top: 14,
          left: 16,
          zIndex: 10,
          display: "flex",
          flexDirection: "column",
          gap: 7,
          pointerEvents: "none",
        }}
      >
        <div style={{ pointerEvents: "auto" }}>
          <div
            style={{
              fontSize: "13px",
              fontWeight: 600,
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              color: "rgba(242, 247, 255, 0.94)",
            }}
          >
            3D Wireframe Brain
          </div>
          <div
            style={{
              fontSize: "11px",
              color: "rgba(165, 190, 220, 0.65)",
              marginTop: 2,
            }}
          >
            Hover any part to learn what it does · Drag to rotate
          </div>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", pointerEvents: "auto" }}>
          <button
            type="button"
            style={pillBtn(showAtlas)}
            onClick={() => setShowAtlas((v: boolean) => !v)}
          >
            {showAtlas ? "Hide Atlas" : "Atlas (45)"}
          </button>
          <button
            type="button"
            style={pillBtn(holdGlow)}
            onClick={() => setHoldGlow((v: boolean) => !v)}
            title="Default is a brief breathing glow (~6s). Toggle Hold to keep lit."
          >
            {holdGlow ? "Hold: On" : "Brief Pulse"}
          </button>
          <button
            type="button"
            style={pillBtn(autoOrbit)}
            onClick={() => setAutoOrbit((v: boolean) => !v)}
          >
            {autoOrbit ? "Orbit: On" : "Orbit: Off"}
          </button>
          <button type="button" style={pillBtn(false)} onClick={handleResetView}>
            Reset
          </button>
          {(activeTrigger || selectedRegionId) && (
            <button type="button" style={pillBtn(false)} onClick={handleClear}>
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Left Atlas Drawer */}
      {showAtlas && (
        <div className="brain-atlas"
          style={{
            position: "absolute",
            top: 90,
            left: 16,
            bottom: 108,
            width: 240,
            zIndex: 12,
            background: "rgba(6, 8, 12, 0.88)",
            border: "1px solid rgba(255, 255, 255, 0.12)",
            borderRadius: "10px",
            backdropFilter: "blur(12px)",
            overflowY: "auto",
            padding: "8px 8px 12px",
          }}
        >
          {regionsByDivision.map((group) => (
            <div key={group.division} style={{ marginBottom: 8 }}>
              <div
                style={{
                  fontSize: "10px",
                  fontWeight: 600,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  color: "rgba(148, 184, 224, 0.7)",
                  padding: "4px 6px",
                }}
              >
                {group.division}
              </div>
              {group.regions.map((r) => {
                const isSel = selectedRegionId === r.id;
                const isCause = activeTrigger?.causeRegions.includes(r.id) ?? false;
                const isRes = activeTrigger?.resultRegions.includes(r.id) ?? false;
                const isReg = activeTrigger?.regulatorRegions.includes(r.id) ?? false;
                const dot = isCause
                  ? activeTrigger?.neonHex
                  : isRes
                    ? activeTrigger?.secondaryHex
                    : isReg
                      ? "#B0E8FF"
                      : null;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRegionId(r.id)}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      background: isSel ? "rgba(0, 240, 255, 0.14)" : "transparent",
                      border: "none",
                      borderRadius: "6px",
                      padding: "4px 7px",
                      color: isSel ? "#7CF7FF" : "rgba(226, 236, 248, 0.86)",
                      fontSize: "11px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                    }}
                  >
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {r.name}
                    </span>
                    {dot && (
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          flexShrink: 0,
                          background: dot,
                          boxShadow: "0 0 8px " + dot,
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* Clean Compact Top-Right Card (Only shown when a circuit or region is clicked) */}
      {(activeTrigger || selectedRegion) && (
        <div className={"brain-details" + (phoneCardOpen ? " brain-details-open" : " brain-details-collapsed")}
          style={{
            position: "absolute",
            top: 14,
            right: 16,
            zIndex: 12,
            width: 306,
            maxHeight: "calc(100vh - 130px)",
            overflowY: "auto",
            background: "rgba(6, 8, 12, 0.84)",
            border: "1px solid rgba(255, 255, 255, 0.12)",
            borderRadius: "10px",
            backdropFilter: "blur(12px)",
            padding: "12px 14px",
          }}
        >
          <button
            type="button"
            className="brain-card-toggle"
            aria-expanded={phoneCardOpen}
            onClick={() => setPhoneCardOpen((v: boolean) => !v)}
          >
            <span className="brain-card-dot" style={{ background: activeTrigger ? activeTrigger.neonHex : "#00F0FF" }} />
            <span className="brain-card-title">{selectedRegion ? selectedRegion.shortName : activeTrigger ? activeTrigger.label : ""}</span>
            <span className="brain-card-hint">{phoneCardOpen ? "Hide details" : "Details"}</span>
            <span className="brain-card-chev">{phoneCardOpen ? "▾" : "▴"}</span>
          </button>
          <div className="brain-details-body">
          {selectedRegion ? (
            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 8,
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: "10px",
                      textTransform: "uppercase",
                      letterSpacing: "0.08em",
                      color: "#00F0FF",
                      fontWeight: 600,
                    }}
                  >
                    {selectedRegion.division}
                  </div>
                  <div style={{ fontSize: "14px", fontWeight: 600, marginTop: 2 }}>
                    {selectedRegion.name}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedRegionId(null)}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "rgba(180, 198, 220, 0.7)",
                    fontSize: "13px",
                    cursor: "pointer",
                  }}
                >
                  ×
                </button>
              </div>

              <div style={{ marginTop: 9, fontSize: "12px", lineHeight: 1.48 }}>
                <div style={{ color: "rgba(160, 188, 220, 0.72)", fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  What it is
                </div>
                <div style={{ color: "rgba(232, 240, 252, 0.92)", marginTop: 2 }}>
                  {selectedRegion.whatItIs}
                </div>
              </div>

              <div style={{ marginTop: 9, fontSize: "12px", lineHeight: 1.48 }}>
                <div style={{ color: "rgba(160, 188, 220, 0.72)", fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  What it does
                </div>
                <div style={{ color: "rgba(232, 240, 252, 0.92)", marginTop: 2 }}>
                  {selectedRegion.whatItDoes}
                </div>
              </div>

              <div
                style={{
                  marginTop: 10,
                  paddingTop: 8,
                  borderTop: "1px solid rgba(255,255,255,0.08)",
                  fontFamily: theme.font.mono,
                  fontSize: "10px",
                  color: "rgba(160, 184, 212, 0.72)",
                }}
              >
                {selectedRegion.brodmann} · MNI {selectedRegion.mni}
              </div>

              {activeTrigger && (
                <button
                  type="button"
                  onClick={() => setSelectedRegionId(null)}
                  style={{
                    marginTop: 9,
                    background: "rgba(255,255,255,0.06)",
                    border: "1px solid rgba(255,255,255,0.12)",
                    borderRadius: "6px",
                    color: "rgba(232,238,247,0.88)",
                    fontSize: "11px",
                    padding: "4px 8px",
                    cursor: "pointer",
                  }}
                >
                  ← Back to {activeTrigger.label}
                </button>
              )}
            </div>
          ) : activeTrigger ? (
            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: activeTrigger.neonHex,
                      boxShadow: "0 0 10px " + activeTrigger.neonHex,
                    }}
                  />
                  <div>
                    <div
                      style={{
                        fontSize: "10px",
                        textTransform: "uppercase",
                        letterSpacing: "0.08em",
                        color: "rgba(165, 188, 215, 0.68)",
                      }}
                    >
                      {activeTrigger.category}
                    </div>
                    <div style={{ fontSize: "15px", fontWeight: 600 }}>
                      {activeTrigger.label}
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <button
                    type="button"
                    onClick={() => handleTriggerClick(activeTrigger)}
                    style={{
                      background: "rgba(255,255,255,0.07)",
                      border: "1px solid rgba(255,255,255,0.14)",
                      borderRadius: "5px",
                      color: activeTrigger.neonHex,
                      fontSize: "10.5px",
                      padding: "3px 7px",
                      cursor: "pointer",
                    }}
                  >
                    Replay
                  </button>
                  <button
                    type="button"
                    onClick={handleClear}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "rgba(180, 198, 220, 0.7)",
                      fontSize: "14px",
                      cursor: "pointer",
                    }}
                  >
                    ×
                  </button>
                </div>
              </div>

              {/* Plain-English 1-sentence summary */}
              <div
                style={{
                  marginTop: 9,
                  fontSize: "12px",
                  lineHeight: 1.48,
                  color: "rgba(232, 240, 252, 0.9)",
                }}
              >
                {activeTrigger.simpleSummary}
              </div>

              {/* Cause (Driver) */}
              <div style={{ marginTop: 10 }}>
                <div
                  style={{
                    fontSize: "10px",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.07em",
                    color: activeTrigger.neonHex,
                    marginBottom: 4,
                  }}
                >
                  Cause (Starts it)
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {activeTrigger.causeRegions.map((rid) => {
                    const rm = regionMap.get(rid);
                    if (!rm) return null;
                    return (
                      <button
                        key={rid}
                        type="button"
                        onClick={() => setSelectedRegionId(rid)}
                        style={{
                          background: "rgba(255,255,255,0.07)",
                          border: "1px solid " + activeTrigger.neonHex + "88",
                          borderRadius: "5px",
                          color: "#FFFFFF",
                          fontSize: "10.5px",
                          padding: "2px 6px",
                          cursor: "pointer",
                        }}
                      >
                        {rm.shortName}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Result (Downstream) */}
              <div style={{ marginTop: 8 }}>
                <div
                  style={{
                    fontSize: "10px",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.07em",
                    color: activeTrigger.secondaryHex,
                    marginBottom: 4,
                  }}
                >
                  Result (Lights up next)
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {activeTrigger.resultRegions.map((rid) => {
                    const rm = regionMap.get(rid);
                    if (!rm) return null;
                    return (
                      <button
                        key={rid}
                        type="button"
                        onClick={() => setSelectedRegionId(rid)}
                        style={{
                          background: "rgba(255,255,255,0.04)",
                          border: "1px solid " + activeTrigger.secondaryHex + "66",
                          borderRadius: "5px",
                          color: "rgba(232,240,252,0.92)",
                          fontSize: "10.5px",
                          padding: "2px 6px",
                          cursor: "pointer",
                        }}
                      >
                        {rm.shortName}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Regulator (Brake / Feedback) */}
              {activeTrigger.regulatorRegions.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <div
                    style={{
                      fontSize: "10px",
                      fontWeight: 600,
                      textTransform: "uppercase",
                      letterSpacing: "0.07em",
                      color: "#B0E8FF",
                      marginBottom: 4,
                    }}
                  >
                    Regulator (Brake / Control)
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                    {activeTrigger.regulatorRegions.map((rid) => {
                      const rm = regionMap.get(rid);
                      if (!rm) return null;
                      return (
                        <button
                          key={rid}
                          type="button"
                          onClick={() => setSelectedRegionId(rid)}
                          style={{
                            background: "rgba(176, 232, 255, 0.06)",
                            border: "1px solid rgba(176, 232, 255, 0.3)",
                            borderRadius: "5px",
                            color: "rgba(216, 236, 252, 0.9)",
                            fontSize: "10.5px",
                            padding: "2px 6px",
                            cursor: "pointer",
                          }}
                        >
                          {rm.shortName}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Key Brain Chemicals */}
              <div
                style={{
                  marginTop: 9,
                  fontSize: "10.5px",
                  fontFamily: theme.font.mono,
                  color: "rgba(186, 210, 238, 0.85)",
                }}
              >
                {activeTrigger.neurotransmitters.join(" · ")}
              </div>

              {/* Tiny Animation Legend + Expandable Science Details */}
              <div
                style={{
                  marginTop: 8,
                  paddingTop: 7,
                  borderTop: "1px solid rgba(255,255,255,0.08)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  fontSize: "10px",
                  color: "rgba(155, 178, 206, 0.72)",
                }}
              >
                <span>Comet = Excite · Ring = Brake</span>
                <button
                  type="button"
                  onClick={() => setShowMoreDetails((v: boolean) => !v)}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "rgba(180, 210, 245, 0.82)",
                    fontSize: "10px",
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  {showMoreDetails ? "Less" : "Sources"}
                </button>
              </div>

              {showMoreDetails && (
                <div
                  style={{
                    marginTop: 6,
                    fontSize: "10px",
                    lineHeight: 1.4,
                    color: "rgba(155, 178, 206, 0.72)",
                  }}
                >
                  Based on: {activeTrigger.sources}
                </div>
              )}
            </div>
          ) : null}
          </div>
        </div>
      )}

      {/* Clean Plain-English Hover Tooltip (What it is + What it does) */}
      {hoveredRegion && !dragRef.current.dragging && (
        <div className="brain-tooltip"
          style={{
            position: "absolute",
            left: tooltipLeft,
            top: tooltipTop,
            zIndex: 25,
            pointerEvents: "none",
            width: 252,
            background: "rgba(6, 8, 13, 0.93)",
            border: "1px solid rgba(255, 255, 255, 0.18)",
            borderRadius: "8px",
            padding: "8px 10px",
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.7)",
          }}
        >
          <div style={{ fontSize: "12px", fontWeight: 600, color: "#FFFFFF" }}>
            {hoveredRegion.name}
          </div>
          <div
            style={{
              fontSize: "11px",
              lineHeight: 1.4,
              color: "rgba(190, 212, 236, 0.86)",
              marginTop: 4,
            }}
          >
            <strong style={{ color: "rgba(255,255,255,0.92)", fontWeight: 600 }}>
              What it is:{" "}
            </strong>
            {hoveredRegion.whatItIs}
          </div>
          <div
            style={{
              fontSize: "11px",
              lineHeight: 1.4,
              color: "rgba(190, 212, 236, 0.86)",
              marginTop: 3,
            }}
          >
            <strong style={{ color: "rgba(255,255,255,0.92)", fontWeight: 600 }}>
              What it does:{" "}
            </strong>
            {hoveredRegion.whatItDoes}
          </div>
        </div>
      )}

      {/* Bottom Dock: Category Switcher + Clickable Trigger Pills */}
      <div className="brain-dock"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 15,
          padding: "8px 14px 12px",
          background:
            "linear-gradient(to top, rgba(0,0,0,0.96) 66%, rgba(0,0,0,0) 100%)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 7,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            background: "rgba(12, 14, 20, 0.86)",
            border: "1px solid rgba(255, 255, 255, 0.1)",
            borderRadius: "999px",
            padding: "3px 4px",
          }}
        >
          {CATEGORIES.map((cat) => {
            const isActive = activeCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                style={{
                  background: isActive ? "rgba(255, 255, 255, 0.15)" : "transparent",
                  border: "none",
                  borderRadius: "999px",
                  color: isActive ? "#FFFFFF" : "rgba(176, 194, 218, 0.72)",
                  fontSize: "10.5px",
                  fontWeight: isActive ? 600 : 500,
                  letterSpacing: "0.03em",
                  padding: "3px 10px",
                  cursor: "pointer",
                }}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            maxWidth: "100%",
            overflowX: "auto",
            padding: "2px 4px 4px",
            scrollbarWidth: "thin",
          }}
        >
          {visibleTriggers.map((trig) => {
            const isSelected = activeTrigger?.id === trig.id;
            return (
              <button
                key={trig.id}
                type="button"
                onClick={() => handleTriggerClick(trig)}
                style={{
                  flexShrink: 0,
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  background: isSelected
                    ? trig.neonHex + "24"
                    : "rgba(12, 14, 20, 0.82)",
                  border: isSelected
                    ? "1px solid " + trig.neonHex
                    : "1px solid rgba(255, 255, 255, 0.13)",
                  boxShadow: isSelected ? "0 0 14px " + trig.neonHex + "55" : "none",
                  borderRadius: "8px",
                  color: isSelected ? "#FFFFFF" : "rgba(224, 234, 246, 0.88)",
                  fontSize: "11.5px",
                  fontWeight: isSelected ? 600 : 500,
                  padding: "6px 11px",
                  cursor: "pointer",
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: trig.neonHex,
                    boxShadow: "0 0 7px " + trig.neonHex,
                  }}
                />
                <span>{trig.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
