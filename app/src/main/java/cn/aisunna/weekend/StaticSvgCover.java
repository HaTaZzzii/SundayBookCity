package cn.aisunna.weekend;

import org.xml.sax.Attributes;
import org.xml.sax.SAXException;
import org.xml.sax.helpers.DefaultHandler;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Accept a bounded subset of static cover artwork before passing it to the bitmap renderer. */
final class StaticSvgCover extends DefaultHandler {
    private static final String SVG = "http://www.w3.org/2000/svg";
    private static final String XLINK = "http://www.w3.org/1999/xlink";
    private static final Set<String> ELEMENTS = words("svg g defs symbol rect circle ellipse line polyline polygon path text tspan title desc style linearGradient radialGradient stop clipPath use");
    private static final Set<String> DRAWABLE = words("svg g symbol rect circle ellipse line polyline polygon path text tspan");
    private static final Set<String> LAYOUT = words("id class version baseProfile viewBox preserveAspectRatio x y width height rx ry cx cy r x1 x2 y1 y2 fx fy d points transform dx dy rotate gradientUnits gradientTransform spreadMethod offset clipPathUnits type");
    private static final Set<String> PAINT = words("fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset opacity color font-family font-size font-style font-weight text-anchor text-decoration letter-spacing word-spacing stop-color stop-opacity clip-rule display visibility vector-effect dominant-baseline");
    private static final Pattern ID = Pattern.compile("[\\p{L}_][\\p{L}\\p{N}_.:-]{0,127}");
    private static final Pattern LOCAL_PAINT = Pattern.compile("url\\(\\s*['\"]?#([\\p{L}_][\\p{L}\\p{N}_.:-]{0,127})['\"]?\\s*\\)", Pattern.CASE_INSENSITIVE);
    private static final Pattern CSS_RULE = Pattern.compile("\\s*([^{]+)\\{([^{}]*)\\}");
    private static final Pattern SELECTOR = Pattern.compile("(?:[a-zA-Z]+)?[.#][a-zA-Z_][a-zA-Z0-9_-]*|[a-zA-Z]+");

    private final Map<String,String> ids = new HashMap<>();
    private final Set<String> useTargets = new HashSet<>(), groupsWithUse = new HashSet<>();
    private final Set<String> paintTargets = new HashSet<>(), clips = new HashSet<>(), linkedGradients = new HashSet<>();
    private final Deque<String> ancestorIds = new ArrayDeque<>();
    private StringBuilder stylesheet;
    private int nodes, depth, clipDepth, uses, rules;

    private static Set<String> words(String names) { return new HashSet<>(Arrays.asList(names.split(" "))); }

    static byte[] validate(String xml) throws IOException {
        if (xml.length() > 256 * 1024) throw new IOException("SVG 封面超过上限。");
        // Use the same entity/DTD handling as EPUB chapters. Drop any original
        // encoding declaration because the renderer receives freshly encoded UTF-8.
        String normalized = BookImporter.normalizedXml(xml).trim().replaceFirst("^<\\?xml\\s+[^?]*\\?>", "");
        BookImporter.parseXml(normalized, new StaticSvgCover());
        return normalized.getBytes(StandardCharsets.UTF_8);
    }

    private void require(boolean ok) throws SAXException {
        if (!ok) throw new SAXException("不支持此 SVG 封面的结构。");
    }

    @Override public void processingInstruction(String target, String data) throws SAXException { require(false); }

    @Override public void startElement(String uri, String tag, String qname, Attributes attrs) throws SAXException {
        require((uri.isEmpty() || uri.equals(SVG)) && ELEMENTS.contains(tag));
        require(++nodes <= 768 && ++depth <= 24 && attrs.getLength() <= 40 && stylesheet == null);
        require(depth != 1 || tag.equals("svg"));
        String id = attrs.getValue("id");
        if (id != null) require(ID.matcher(id).matches() && ids.put(id,tag) == null);
        ancestorIds.push(id == null ? "" : id);
        if (tag.equals("clipPath")) { require(clipDepth == 0); clipDepth = depth; }
        if (tag.equals("style")) stylesheet = new StringBuilder();
        if (tag.equals("use")) {
            require(++uses <= 16 && clipDepth == 0);
            groupsWithUse.addAll(ancestorIds);
        }
        for (int i = 0; i < attrs.getLength(); i++) {
            String ns = attrs.getURI(i), key = attrs.getLocalName(i), value = attrs.getValue(i).trim();
            if (ns.equals("http://www.w3.org/2000/xmlns/")) continue;
            if (ns.equals("http://www.w3.org/XML/1998/namespace")) {
                require(key.equals("space") || key.equals("lang")); continue;
            }
            require(ns.isEmpty() || (ns.equals(XLINK) && key.equals("href")));
            if (key.equals("href")) {
                require(value.startsWith("#") && ID.matcher(value.substring(1)).matches());
                if (tag.equals("use")) useTargets.add(value.substring(1));
                else {
                    require(isGradient(tag) && id != null);
                    linkedGradients.add(id);
                    // A gradient may only inherit from a terminal gradient.
                    gradientLinks.add(value.substring(1));
                }
            } else if (key.equals("style")) declarations(value);
            else if (key.equals("clip-path")) {
                require(clipDepth == 0);
                if (!value.equals("none")) clips.add(reference(value));
            } else if (PAINT.contains(key)) paint(key,value);
            else require(LAYOUT.contains(key));
        }
    }

    private final Set<String> gradientLinks = new HashSet<>();
    private static boolean isGradient(String tag) { return "linearGradient".equals(tag) || "radialGradient".equals(tag); }

    private String reference(String value) throws SAXException {
        Matcher ref = LOCAL_PAINT.matcher(value);
        require(ref.matches());
        return ref.group(1);
    }

    private void paint(String key, String value) throws SAXException {
        require(PAINT.contains(key) && value.length() <= 512 && value.indexOf('\\') < 0 &&
                value.indexOf('@') < 0 && value.indexOf('/') < 0 && value.indexOf('!') < 0);
        if (value.toLowerCase(Locale.ROOT).contains("url")) {
            require(key.equals("fill") || key.equals("stroke"));
            paintTargets.add(reference(value));
        }
    }

    private void declarations(String style) throws SAXException {
        for (String entry : style.split(";")) {
            if (entry.trim().isEmpty()) continue;
            int sep = entry.indexOf(':');
            require(sep > 0);
            paint(entry.substring(0,sep).trim(), entry.substring(sep+1).trim());
        }
    }

    @Override public void characters(char[] chars, int start, int n) throws SAXException {
        if (stylesheet != null) {
            require(stylesheet.length() + n <= 16384);
            stylesheet.append(chars,start,n);
        }
    }

    @Override public void endElement(String uri, String tag, String qname) throws SAXException {
        if (tag.equals("style")) {
            String css = stylesheet.toString().trim();
            Matcher rule = CSS_RULE.matcher(css);
            int start = 0;
            while (start < css.length()) {
                require(rule.region(start,css.length()).lookingAt() && ++rules <= 96);
                String[] selectors = rule.group(1).trim().split(",");
                require(selectors.length <= 12);
                for (String selector : selectors) require(SELECTOR.matcher(selector.trim()).matches());
                declarations(rule.group(2));
                start = rule.end();
            }
            stylesheet = null;
        }
        if (depth == clipDepth) clipDepth = 0;
        depth--;
        ancestorIds.pop();
    }

    @Override public void endDocument() throws SAXException {
        // Bounds the effective paint tree: a referenced subtree cannot contain a
        // further use, a referenced gradient cannot chain and clips cannot recurse.
        for (String id : useTargets) require(DRAWABLE.contains(ids.get(id)) && !groupsWithUse.contains(id));
        for (String id : gradientLinks) require(isGradient(ids.get(id)) && !linkedGradients.contains(id));
        for (String id : paintTargets) require(isGradient(ids.get(id)));
        for (String id : clips) require("clipPath".equals(ids.get(id)));
    }
}
