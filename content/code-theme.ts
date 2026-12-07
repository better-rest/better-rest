// Code highlighting with few colors: names in green, keywords in purple,
// strings in peach, and everything else, punctuation included, in the text
// color. Dark mode's green is the accent. The light accent is too dark to tell
// names from text, so light mode uses a brighter green.

export const accent = { light: "#1F5C4A", dark: "#3FA683" };

interface Palette {
	background: string;
	text: string;
	comment: string;
	keyword: string;
	name: string;
	string: string;
}

const codeTheme = (name: string, type: "light" | "dark", c: Palette) => ({
	name,
	type,
	colors: { "editor.background": c.background, "editor.foreground": c.text },
	settings: [
		{ settings: { foreground: c.text, background: c.background } },
		{
			scope: ["comment", "punctuation.definition.comment"],
			settings: { foreground: c.comment },
		},
		{
			scope: [
				"keyword",
				"storage",
				"variable.language",
				"constant.language",
				"entity.name.tag",
				"support.class.component",
				"punctuation.definition.template-expression",
				"punctuation.section.embedded",
			],
			settings: { foreground: c.keyword },
		},
		// Operators read as punctuation, except the ones that are words.
		{
			scope: ["keyword.operator", "punctuation"],
			settings: { foreground: c.text },
		},
		{
			scope: [
				"keyword.operator.new",
				"keyword.operator.expression",
				"keyword.operator.ternary",
			],
			settings: { foreground: c.keyword },
		},
		{
			scope: [
				"entity.name.function",
				"support.function",
				"variable.function",
				"variable.other.readwrite",
				"variable.other.constant",
				"variable.other.object",
				"variable.parameter",
				"entity.name.type",
				"entity.other.inherited-class",
				"support.type",
				"entity.other.attribute-name",
				"markup.heading",
			],
			settings: { foreground: c.name },
		},
		{
			scope: [
				"string",
				"punctuation.definition.string",
				"constant.numeric",
				"constant.character",
				"markup.inline.raw",
			],
			settings: { foreground: c.string },
		},
		{
			scope: [
				"meta.object-literal.key",
				"variable.other.property",
				"support.variable",
			],
			settings: { foreground: c.text },
		},
	],
});

export const codeThemes = {
	light: codeTheme("better-rest-light", "light", {
		background: "#FFFFFF",
		text: "#1C2421",
		comment: "#7A8781",
		keyword: "#7445B5",
		name: "#15795A",
		string: "#A8501F",
	}),
	dark: codeTheme("better-rest-dark", "dark", {
		background: "#0E1211",
		text: "#E4EAE7",
		comment: "#6B7873",
		keyword: "#C3A6F2",
		name: accent.dark,
		string: "#F0C7A0",
	}),
};
