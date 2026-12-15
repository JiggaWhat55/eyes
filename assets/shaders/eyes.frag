#version 300 es
precision highp float;

in vec2 vScreenUv; // (0,0) top-left -> (1,1) bottom-right
out vec4 fragColor;

uniform sampler2D uSkinTex;   // 1344x756 RGBA open orbital skin
uniform sampler2D uLidTex;    // 1344x756 RGBA closed lid + downward lashes
uniform sampler2D uIrisTex;   // 1024x1024 RGBA macro hazel-green iris

uniform vec2  uResolution;    // Viewport width, height in px
uniform vec2  uGaze;          // Smoothed gaze target (-1..1, -1..1) [x: +right, y: +up]
uniform float uBlink;         // 0.0 = open, 1.0 = closed
uniform float uHarder;        // 0.0 = normal, 1.0 = watching harder
uniform float uPupilScale;    // ~1.0 normal, subtly tighter/reactive when harder
uniform float uTime;          // Elapsed seconds for subtle organic micro-life
uniform float uProximity;     // Face proximity ~1.0 normal, >1.0 closer

const float TEX_W = 1344.0;
const float TEX_H = 756.0;

// Exact calibrated anatomical landmarks in 1344x756 texture pixel space
const vec2  L_EYE_CENTER = vec2(369.5, 391.5);
const vec2  R_EYE_CENTER = vec2(972.5, 391.5);
const float EYE_RADIUS   = 146.0; // Eyeball radius in face-tex pixels
const float IRIS_RADIUS  = 74.5;  // Pre-refraction iris radius -> true 59px apparent iris radius

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
        v += a * noise2(p);
        p = rot * p * 2.05 + vec2(17.1, 31.7);
        a *= 0.5;
    }
    return v;
}

float evalCubicBezierY(vec2 p0, vec2 p1, vec2 p2, vec2 p3, float x) {
    if (x <= p0.x) return p0.y;
    if (x >= p3.x) return p3.y;
    float lo = 0.0;
    float hi = 1.0;
    for (int i = 0; i < 9; i++) {
        float mid = 0.5 * (lo + hi);
        float u = 1.0 - mid;
        float bx = u*u*u*p0.x + 3.0*u*u*mid*p1.x + 3.0*u*mid*mid*p2.x + mid*mid*mid*p3.x;
        if (bx < x) lo = mid; else hi = mid;
    }
    float t = 0.5 * (lo + hi);
    float u = 1.0 - t;
    return u*u*u*p0.y + 3.0*u*u*t*p1.y + 3.0*u*t*t*p2.y + t*t*t*p3.y;
}

void getEyeCurves(float x, bool isRight, out float yOpenTop, out float yOpenBot, out float yClosed) {
    if (!isRight) {
        vec2 o = vec2(232.0, 405.0);
        vec2 i = vec2(483.0, 412.0);
        yOpenTop = evalCubicBezierY(o, vec2(278.0, 316.0), vec2(416.0, 318.0), i, x);
        yOpenBot = evalCubicBezierY(o, vec2(286.0, 456.0), vec2(416.0, 458.0), i, x);
        yClosed  = evalCubicBezierY(vec2(232.0, 415.0), vec2(288.0, 434.0), vec2(416.0, 436.0), vec2(483.0, 414.0), x);
    } else {
        vec2 i = vec2(860.0, 412.0);
        vec2 o = vec2(1111.0, 405.0);
        yOpenTop = evalCubicBezierY(i, vec2(927.0, 318.0), vec2(1064.0, 316.0), o, x);
        yOpenBot = evalCubicBezierY(i, vec2(927.0, 458.0), vec2(1057.0, 456.0), o, x);
        yClosed  = evalCubicBezierY(vec2(860.0, 414.0), vec2(927.0, 436.0), vec2(1055.0, 434.0), vec2(1111.0, 412.0), x);
    }
}

vec3 rotateGazeInv(vec3 v, float yaw, float pitch) {
    float cy = cos(yaw), sy = sin(yaw);
    float cx = cos(pitch), sx = sin(pitch);
    vec3 vx = vec3(v.x, v.y * cx + v.z * sx, -v.y * sx + v.z * cx);
    return vec3(vx.x * cy + vx.z * sy, vx.y, -vx.x * sy + vx.z * cy);
}

vec3 renderEyeball(
    vec2 p,
    vec2 eyeCenter,
    bool isRight,
    float yaw,
    float pitch,
    float pupilScale,
    float dTop,
    float dBot,
    float dCorner
) {
    vec2 rel = (p - eyeCenter) / EYE_RADIUS;

    vec3 rayOrigin = vec3(rel, -4.2);
    vec3 rayDir = normalize(vec3(rel * 0.14, 1.0));
    float b = dot(rayOrigin, rayDir);
    float c = dot(rayOrigin, rayOrigin) - 1.0;
    float disc = b * b - c;
    float tHit = -b - sqrt(max(0.0001, disc));
    vec3 hitPos = rayOrigin + rayDir * tHit;
    vec3 worldNormal = normalize(hitPos);

    vec3 localDir = rotateGazeInv(hitPos, yaw, pitch);
    vec3 localRay = rotateGazeInv(rayDir, yaw, pitch);

    float irisAngleR = IRIS_RADIUS / EYE_RADIUS; // ~0.510
    float rLocal = length(localDir.xy);

    // Corneal dome bulge: smoothly steeper radius inside iris for authentic refraction & specular dome
    float corneaMask = 1.0 - smoothstep(irisAngleR * 0.78, irisAngleR * 1.24, rLocal);
    vec3 localCorneaNormal = normalize(mix(
        localDir,
        normalize(vec3(localDir.xy * 1.38, localDir.z)),
        corneaMask
    ));

    // Refract view ray through wet convex cornea onto recessed concave iris
    vec3 refracted = refract(localRay, localCorneaNormal, 1.0 / 1.376);
    float chamberDepth = mix(0.13, 0.19, smoothstep(0.0, irisAngleR, rLocal));
    vec2 irisPlane = localDir.xy + refracted.xy * (chamberDepth / max(0.25, refracted.z));
    float rIris = length(irisPlane) / irisAngleR;

    // ------------------------------------------------------------------
    // 1. Low-key Photorealistic Sclera + Delicate Branching Capillaries
    // ------------------------------------------------------------------
    float ang = atan(localDir.y, localDir.x);
    vec2 radialVec = localDir.xy * 5.0;
    vec2 warp = vec2(fbm2(radialVec + 2.1), fbm2(radialVec + 8.7)) - 0.5;
    vec2 vCoord1 = vec2(ang * 3.2 + warp.x * 1.8, rLocal * 7.5 + warp.y * 1.6) + (isRight ? 13.7 : 4.2);
    vec2 vCoord2 = vec2(ang * 5.8 - warp.y * 2.1, rLocal * 13.0 + warp.x * 1.9) + (isRight ? 5.1 : 19.3);

    float ridge1 = 1.0 - smoothstep(0.0, 0.065, abs(fbm2(vCoord1) - 0.5));
    float ridge2 = 1.0 - smoothstep(0.0, 0.055, abs(fbm2(vCoord2) - 0.5));
    float veinZone = smoothstep(0.92, 1.32, rIris) * (1.0 - 0.52 * smoothstep(0.18, 0.72, abs(localDir.y)));
    float veinAmt = (ridge1 * 0.58 + ridge2 * 0.42) * veinZone;

    vec3 scleraBase = vec3(0.58, 0.54, 0.52);
    float edgeCool = smoothstep(0.32, 0.92, length(rel));
    scleraBase = mix(scleraBase, vec3(0.42, 0.42, 0.45), edgeCool * 0.42);
    float cornerPink = smoothstep(0.48, 0.96, abs(localDir.x)) * (1.0 - smoothstep(0.0, 0.52, abs(localDir.y)));
    scleraBase = mix(scleraBase, vec3(0.56, 0.40, 0.38), cornerPink * mix(0.34, 0.44, clamp(uHarder - 1.0, 0.0, 1.0)));
    scleraBase = mix(scleraBase, vec3(0.48, 0.17, 0.16), veinAmt * mix(0.25, 0.43, clamp(uHarder - 1.0, 0.0, 1.0)));

    vec3 keyLight = normalize(vec3(-0.30, -0.45, -0.84));
    float diffSclera = 0.52 + 0.50 * max(0.0, dot(worldNormal, keyLight));
    vec3 scleraColor = scleraBase * diffSclera;

    // ------------------------------------------------------------------
    // 2. Macro Hazel-Green Iris + Dynamic Sphincter Pupil Dilation
    // ------------------------------------------------------------------
    vec3 eyeColor = scleraColor;
    if (rIris < 1.12) {
        float defaultPupilR = 0.215;
        float targetPupilR = clamp(defaultPupilR * pupilScale, 0.135, 0.30);
        float texLimbusR = 0.85;

        float rTex;
        if (rIris <= targetPupilR) {
            rTex = (rIris / max(0.001, targetPupilR)) * defaultPupilR;
        } else {
            float tBand = (rIris - targetPupilR) / max(0.001, 1.0 - targetPupilR);
            rTex = mix(defaultPupilR, texLimbusR, tBand);
        }

        vec2 dir2 = length(irisPlane) > 1e-5 ? normalize(irisPlane) : vec2(1.0, 0.0);
        vec2 irisUv = vec2(0.5) + dir2 * (rTex * 0.5);
        vec4 irisSample = texture(uIrisTex, irisUv);

        vec3 irisConeNormal = normalize(vec3(-dir2 * 0.45, -1.0));
        float irisBowlLight = 0.44 + 0.42 * max(0.0, dot(irisConeNormal, normalize(vec3(-0.32 + yaw*0.45, -0.42 - pitch*0.45, -0.84))));
        float limbalDepth = 1.0 - 0.34 * smoothstep(0.72, 0.96, rIris);
        vec3 litIris = pow(max(irisSample.rgb, vec3(0.0)), vec3(1.12)) * irisBowlLight * limbalDepth;

        float pupilMask = 1.0 - smoothstep(targetPupilR - 0.025, targetPupilR + 0.018, rIris);
        litIris = mix(litIris, vec3(0.008, 0.007, 0.007), pupilMask);

        eyeColor = mix(scleraColor, litIris, irisSample.a);
    }

    // ------------------------------------------------------------------
    // 3. Socket Ambient Occlusion, Upper Lid Cast Shadow & Tear Meniscus
    // ------------------------------------------------------------------
    float upperShadow = mix(0.24, 1.0, smoothstep(-2.0, 26.0, dTop));
    float lashComb = 0.88 + 0.12 * sin(p.x * 0.95 + sin(p.x * 0.22) * 1.4);
    float upperLashShadow = mix(lashComb, 1.0, smoothstep(0.0, 14.0, dTop));
    float lowerShadow = mix(0.54, 1.0, smoothstep(-1.0, 9.5, dBot));
    float cornerShadow = mix(0.58, 1.0, smoothstep(0.0, 30.0, dCorner));

    float totalAO = upperShadow * upperLashShadow * lowerShadow * cornerShadow;
    eyeColor *= totalAO;

    float tearRim = (1.0 - smoothstep(0.0, 5.0, dBot)) * smoothstep(4.0, 24.0, dCorner);
    eyeColor = mix(eyeColor, vec3(0.52, 0.40, 0.38) * totalAO, tearRim * 0.32);

    // ------------------------------------------------------------------
    // 4. Wet Tear Film Fresnel + Photographic Softbox Catchlights
    // ------------------------------------------------------------------
    vec2 rotatedCenterOffset = vec2(sin(yaw) * cos(pitch), sin(pitch)) * EYE_RADIUS;
    vec2 dFromCornea = (p - (eyeCenter + rotatedCenterOffset)) / (IRIS_RADIUS * 0.88);
    float rCorneaWorld = length(dFromCornea);
    float domeFactor = 1.0 - smoothstep(0.65, 1.38, rCorneaWorld);
    vec3 specNormal = normalize(mix(
        worldNormal,
        normalize(vec3(dFromCornea * 0.54, -0.84)),
        domeFactor * 0.86
    ));

    vec3 viewVec = normalize(vec3(0.0, 0.0, -1.0));
    vec3 refl = reflect(-viewVec, specNormal);
    float fresnel = pow(1.0 - max(0.0, dot(specNormal, viewVec)), 4.2);

    vec2 winUv = refl.xy - vec2(-0.24, -0.30);
    float boxDist = pow(pow(abs(winUv.x / 0.115), 2.4) + pow(abs(winUv.y / 0.095), 2.4), 1.0 / 2.4);
    float winBox = 1.0 - smoothstep(0.82, 1.08, boxDist);
    float lashSil = mix(0.45 + 0.55 * smoothstep(-0.3, 0.4, sin(winUv.x * 165.0 + winUv.y * 45.0)), 1.0, smoothstep(-0.04, 0.03, winUv.y));
    float specMain = winBox * lashSil * 0.62;

    vec3 light2 = normalize(vec3(0.35, -0.28, -0.89));
    float specPin = pow(max(0.0, dot(refl, light2)), 300.0) * 0.28;

    float tearLineGlint = (1.0 - smoothstep(0.2, 2.0, dBot)) *
                          smoothstep(14.0, 52.0, dCorner) *
                          (0.08 + 0.06 * sin(p.x * 0.16));

    float specOcclude = smoothstep(0.5, 7.0, dTop);
    vec3 specColor = vec3(0.95, 0.96, 0.99) * (specMain + specPin) * specOcclude
                   + vec3(0.75, 0.70, 0.68) * tearLineGlint
                   + vec3(0.42, 0.44, 0.48) * (fresnel * 0.10 * specOcclude);

    eyeColor += specColor;
    float h1 = clamp(uHarder, 0.0, 1.0);
    float h2 = clamp(uHarder - 1.0, 0.0, 1.0);
    eyeColor *= mix(1.0, 1.03, h1) * mix(1.0, 1.05, h2);

    return eyeColor;
}

void main() {
    float texAspect = TEX_W / TEX_H;
    float screenAspect = uResolution.x / max(1.0, uResolution.y);

    float h1 = clamp(uHarder, 0.0, 1.0);
    float h2 = clamp(uHarder - 1.0, 0.0, 1.0);

    // Subtle 4% zoom at Watch Harder, creeping to 11.5% closer at Watch Even Harder
    float zoom = 1.0 + 0.04 * h1 + 0.075 * h2;

    vec2 centered = vScreenUv - vec2(0.5, 0.48);
    vec2 faceUv;
    if (screenAspect < texAspect) {
        float fitW = mix(0.86, 1.0, smoothstep(0.65, 1.55, screenAspect)) / zoom;
        faceUv = vec2(
            0.5 + centered.x * fitW,
            0.5 + centered.y * (fitW * texAspect / screenAspect)
        );
    } else {
        float fitH = 1.00 / zoom;
        faceUv = vec2(
            0.5 + centered.x * (fitH * screenAspect / texAspect),
            0.5 + centered.y * fitH
        );
    }

    if (faceUv.x < 0.0 || faceUv.x > 1.0 || faceUv.y < 0.0 || faceUv.y > 1.0) {
        fragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    vec2 p = faceUv * vec2(TEX_W, TEX_H);

    bool isRight = (p.x > 672.0);
    vec2 eyeCenter = isRight ? R_EYE_CENTER : L_EYE_CENTER;

    float xStart = isRight ? 860.0 : 232.0;
    float xEnd   = isRight ? 1111.0 : 483.0;
    float xClamped = clamp(p.x, xStart, xEnd);

    float yOpenTop, yOpenBot, yClosed;
    getEyeCurves(xClamped, isRight, yOpenTop, yOpenBot, yClosed);

    float horizSpan = (xClamped - xStart) / (xEnd - xStart);
    float cornerFade = sin(clamp(horizSpan, 0.0, 1.0) * 3.14159265);
    float dCorner = min(p.x - xStart, xEnd - p.x);

    float blink = clamp(uBlink, 0.0, 1.0);
    float gazeLidLift = uGaze.y * 4.5 * cornerFade;
    // Harder lifts upper lid 12.5px; Even Harder widens up to 18.5px & drops lower lid 6.5px!
    float harderUpLift = (12.5 * h1 + 6.0 * h2) * cornerFade;
    float harderLoDrop = (3.5 * h1 + 3.0 * h2) * cornerFade;

    float yTargetOpenTop = yOpenTop - gazeLidLift - harderUpLift;
    float yTargetOpenBot = yOpenBot + harderLoDrop;

    float yCurTop = mix(yTargetOpenTop, yClosed, blink);
    float yCurBot = mix(yTargetOpenBot, yClosed + 2.0, blink * 0.14);

    // ------------------------------------------------------------------
    // Layer 0: 3D Ray-Traced Eyeball inside socket
    // ------------------------------------------------------------------
    vec3 color = vec3(0.0);
    bool inEyeBox = (p.x >= xStart - 12.0 && p.x <= xEnd + 12.0 && p.y >= 295.0 && p.y <= 478.0);
    if (inEyeBox) {
        float conv  = 0.022 + 0.024 * clamp(uProximity - 0.85, 0.0, 0.65);
        float yaw   = uGaze.x * 0.42 + (isRight ? -conv : conv);
        float pitch = -uGaze.y * 0.30;

        float hippus = 0.018 * sin(uTime * 1.3) + 0.010 * sin(uTime * 2.9);
        float effPupil = uPupilScale * (1.0 + hippus) * mix(1.0, 0.87, h1) * mix(1.0, 0.88, h2);

        float dTop = p.y - yCurTop;
        float dBot = yCurBot - p.y;
        color = renderEyeball(p, eyeCenter, isRight, yaw, pitch, effPupil, dTop, dBot, dCorner);
    }

    // ------------------------------------------------------------------
    // Layer 1: Open / Widened Orbital Skin Overlay (orbital_skin.png)
    // ------------------------------------------------------------------
    vec2 openUv = faceUv;
    if (inEyeBox && blink < 0.99) {
        float totalUpShift = gazeLidLift + harderUpLift;
        float upperZoneW = smoothstep(262.0, yOpenTop - 10.0, p.y) * (1.0 - smoothstep(yOpenTop + 2.0, yOpenTop + 16.0, p.y));
        openUv.y += (totalUpShift * upperZoneW) / TEX_H;

        float lowerZoneW = (1.0 - smoothstep(yOpenBot + 4.0, yOpenBot + 46.0, p.y)) * smoothstep(yOpenBot - 10.0, yOpenBot + 2.0, p.y);
        openUv.y -= (harderLoDrop * lowerZoneW) / TEX_H;
    }

    vec4 skinSample = texture(uSkinTex, clamp(openUv, 0.0, 1.0));
    float skinAlpha = skinSample.a;
    if (blink > 0.005 && inEyeBox) {
        float apertureSpan = smoothstep(0.0, 16.0, yOpenBot - yOpenTop);
        float lashFadeBand = smoothstep(yOpenTop - 26.0, yOpenTop - 5.0, p.y) * (1.0 - smoothstep(yOpenBot - 2.0, yOpenBot + 6.0, p.y));
        float suppressStatic = smoothstep(0.02, 0.24, blink) * lashFadeBand * apertureSpan;
        skinAlpha *= (1.0 - suppressStatic);
    }
    color = mix(color, skinSample.rgb, skinAlpha);

    // ------------------------------------------------------------------
    // Layer 2: Descending Photographic Upper Eyelid + Lashes (blinking)
    // ------------------------------------------------------------------
    if (blink > 0.005 && p.x > xStart && p.x < xEnd && p.y >= 285.0 && p.y <= yCurBot + 14.0) {
        float dyShift = yClosed - yCurTop;
        float lidMotionWeight = smoothstep(285.0, 328.0, p.y);
        vec2 lidUv = vec2(faceUv.x, (p.y + dyShift * lidMotionWeight) / TEX_H);

        vec4 lidSample = texture(uLidTex, clamp(lidUv, 0.0, 1.0));

        float apertureH = yOpenBot - yOpenTop;
        float cornerClip = smoothstep(4.0, 28.0, apertureH);
        float topClip = smoothstep(yOpenTop - 32.0 * cornerClip, yOpenTop - 8.0, p.y);
        float botClip = 1.0 - smoothstep(yCurBot + 1.0, yCurBot + 11.0, p.y);
        float blinkAppear = smoothstep(0.005, 0.16, blink);
        float lidAlpha = lidSample.a * cornerClip * topClip * botClip * blinkAppear;

        color = mix(color, lidSample.rgb, lidAlpha);
    }

    if (uHarder > 0.001) {
        float distCenter = length((faceUv - vec2(0.5, 0.50)) * vec2(1.0, 1.35));
        float vigAmt = 0.24 * h1 + 0.20 * h2;
        float vig = 1.0 - vigAmt * smoothstep(0.22, 0.60, distCenter);
        color *= vig;
    }

    float edgeClamp = smoothstep(0.0, 0.02, faceUv.x) * smoothstep(1.0, 0.98, faceUv.x) *
                      smoothstep(0.0, 0.03, faceUv.y) * smoothstep(1.0, 0.97, faceUv.y);
    color *= edgeClamp;

    fragColor = vec4(color, 1.0);
}
