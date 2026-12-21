(function(){
  "use strict";
  const LOW_SNOW_STATES = new Set(["AL","AR","FL","GA","KY","LA","MS","NC","OK","SC","TN","TX","VA"]);
  const MODERATE_STATES = new Set(["DE","DC","IN","MD","MO","NJ","OH","PA","WV"]);
  const SNOWBELT_STATES = new Set(["AK","CO","CT","IA","IL","MA","ME","MI","MN","MT","ND","NE","NH","NY","RI","SD","VT","WI","WY"]);
  const ALERT_WEIGHTS = [
    [/blizzard warning/i, 26, "Blizzard Warning"],
    [/ice storm warning/i, 26, "Ice Storm Warning"],
    [/winter storm warning/i, 20, "Winter Storm Warning"],
    [/snow squall warning/i, 16, "Snow Squall Warning"],
    [/winter weather advisory/i, 9, "Winter Weather Advisory"],
    [/freezing rain advisory/i, 10, "Freezing Rain Advisory"],
    [/wind chill warning/i, 10, "Wind Chill Warning"],
    [/wind chill advisory/i, 6, "Wind Chill Advisory"],
    [/lake effect snow warning/i, 20, "Lake Effect Snow Warning"],
    [/lake effect snow advisory/i, 9, "Lake Effect Snow Advisory"]
  ];

  function clamp(n,min,max){return Math.max(min,Math.min(max,n));}
  function round1(n){return Math.round(n*10)/10;}
  function thresholdForState(state){
    if(LOW_SNOW_STATES.has(state)) return {inches:1.5,label:"low-snow region",note:"Districts here usually have less snow equipment, so smaller overnight totals matter more."};
    if(SNOWBELT_STATES.has(state)) return {inches:5,label:"snowbelt region",note:"Districts here are usually better equipped, so the model needs a larger overnight total before the estimate rises sharply."};
    if(MODERATE_STATES.has(state)) return {inches:3,label:"moderate-snow region",note:"The model uses a mid-range overnight snow threshold for this region."};
    return {inches:3.5,label:"general US region",note:"The model uses a general overnight snow threshold because local district thresholds vary."};
  }
  function scoreEstimate(input){
    const snow = Math.max(0, Number(input.snowInches)||0);
    const morningSnow = Math.max(0, Number(input.morningSnowInches)||0);
    const ice = Math.max(0, Number(input.iceInches)||0);
    const minTempF = Number.isFinite(Number(input.minTempF)) ? Number(input.minTempF) : 32;
    const windMph = Math.max(0, Number(input.windMph)||0);
    const pop = clamp(Number(input.precipChance)||0,0,100);
    const alerts = Array.isArray(input.alerts) ? input.alerts : [];
    const threshold = thresholdForState(input.state || "");
    const factors = [];
    let score = 0;

    if(input.isWeekend){
      return {score:0,label:"No regular school day",threshold,factors:["The selected date is a weekend, so regular school closure odds are not estimated."],confidence:"High"};
    }

    let snowPoints = 0;
    if(snow > 0){
      snowPoints = clamp((snow/threshold.inches)*30, 2, 45);
      if(snow >= threshold.inches*1.6) snowPoints = clamp(snowPoints+7,0,48);
      score += snowPoints;
      factors.push(`Forecast overnight snow is ${round1(snow)} in, compared with a ${threshold.inches} in regional reference point (+${Math.round(snowPoints)}).`);
    } else {
      factors.push(`No measurable overnight snow is in the ${input.sourceLabel || "National Weather Service"} forecast for the school window (+0).`);
    }

    if(snow > 0 && morningSnow >= snow*0.5){
      score += 8; factors.push("Much of the snow is timed near the morning bus window, leaving less time to clear roads (+8).");
    } else if(snow > 0 && morningSnow < snow*0.2){
      score -= 5; factors.push("Most snow is forecast earlier, which gives road crews more clearing time (-5).");
    }

    if(ice >= 0.25){ score += 22; factors.push(`Forecast ice is ${round1(ice)} in, a major bus-route hazard (+22).`); }
    else if(ice >= 0.1){ score += 14; factors.push(`Forecast ice is ${round1(ice)} in, enough to make untreated roads slick (+14).`); }
    else if(ice > 0){ score += 7; factors.push("A small amount of ice is forecast, which can still affect bridges and untreated roads (+7)."); }

    let alertPoints = 0;
    const matchedAlerts = [];
    for(const alert of alerts){
      const event = String(alert.event || alert || "");
      for(const [pattern, points, label] of ALERT_WEIGHTS){
        if(pattern.test(event)){ alertPoints += points; matchedAlerts.push(label); break; }
      }
    }
    alertPoints = clamp(alertPoints,0,30);
    if(alertPoints){ score += alertPoints; factors.push(`Active NWS winter alert coverage adds risk: ${[...new Set(matchedAlerts)].join(", ")} (+${alertPoints}).`); }

    if((snow > 0 || ice > 0 || alertPoints > 0)){
      if(minTempF <= 0){ score += 12; factors.push(`Morning temperatures near ${Math.round(minTempF)}°F raise cold and refreeze risk (+12).`); }
      else if(minTempF <= 15){ score += 7; factors.push(`Morning temperatures near ${Math.round(minTempF)}°F help snow and ice stick (+7).`); }
      else if(minTempF <= 25){ score += 3; factors.push(`Morning temperatures near ${Math.round(minTempF)}°F are cold enough for accumulation (+3).`); }
      else if(minTempF > 34 && ice === 0){ score -= 8; factors.push(`Morning temperatures near ${Math.round(minTempF)}°F may limit accumulation (-8).`); }
    }

    if(windMph >= 35){ score += 8; factors.push(`Wind near ${Math.round(windMph)} mph can cause drifting and low visibility (+8).`); }
    else if(windMph >= 25){ score += 4; factors.push(`Wind near ${Math.round(windMph)} mph can blow snow back onto roads (+4).`); }

    if(pop < 30 && snow < 0.2 && ice === 0 && alertPoints === 0){
      score = Math.min(score, 4); factors.push("Precipitation chances are low and no winter alert is active, so the estimate stays low.");
    }

    const level = String(input.schoolLevel || "district");
    if(level === "elementary"){ score += 4; factors.push("Elementary routes often use more cautious thresholds for young riders (+4)."); }
    if(level === "district"){ score += 2; factors.push("District-wide decisions must cover the hardest bus routes, not just one neighborhood (+2)."); }
    if(level === "college"){ score -= 12; factors.push("Colleges and universities usually close less readily than K-12 districts (-12)."); }

    if(snow === 0 && ice === 0 && alertPoints === 0 && minTempF > 32) score = Math.min(score, 3);
    score = Math.round(clamp(score,0,95));
    const label = score >= 75 ? "Very high" : score >= 50 ? "High" : score >= 25 ? "Moderate" : "Low";
    const confidence = input.dataComplete === false ? "Low" : (Number(input.leadHours)||0) <= 30 ? "High" : (Number(input.leadHours)||0) <= 72 ? "Medium" : "Low";
    return {score,label,threshold,factors,confidence,matchedAlerts};
  }

  function parseDurationMs(duration){
    const m = String(duration||"").match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
    if(!m) return 0;
    return ((Number(m[1])||0)*86400 + (Number(m[2])||0)*3600 + (Number(m[3])||0)*60 + (Number(m[4])||0))*1000;
  }
  function sumGridAmount(values, startMs, endMs){
    let total = 0; let found = false;
    for(const item of values || []){
      const [startText,durationText] = String(item.validTime||"").split("/");
      const start = Date.parse(startText); const dur = parseDurationMs(durationText);
      if(!Number.isFinite(start) || !dur) continue;
      const end = start + dur;
      const overlap = Math.max(0, Math.min(end,endMs)-Math.max(start,startMs));
      if(overlap > 0 && item.value != null){ found = true; total += Number(item.value) * (overlap/dur); }
    }
    return {value:total,found};
  }
  function extremeGridValue(values,startMs,endMs,mode){
    let result = null;
    for(const item of values || []){
      const [startText,durationText] = String(item.validTime||"").split("/");
      const start = Date.parse(startText); const dur = parseDurationMs(durationText);
      if(!Number.isFinite(start) || !dur || item.value == null) continue;
      const end = start + dur;
      if(end <= startMs || start >= endMs) continue;
      const v = Number(item.value);
      if(result === null || (mode === "min" ? v < result : v > result)) result = v;
    }
    return result;
  }
  function localDateKey(date,timeZone){
    return new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
  }
  function windowForDate(hourlyPeriods,dateKey,timeZone){
    const periods = hourlyPeriods || [];
    let midnight = null;
    for(const p of periods){
      const start = new Date(p.startTime);
      if(localDateKey(start,timeZone) === dateKey){
        const hour = Number(new Intl.DateTimeFormat("en-US",{timeZone,hour:"2-digit",hourCycle:"h23"}).format(start));
        if(hour === 0){ midnight = start; break; }
        if(!midnight) midnight = new Date(start.getTime() - hour*3600000);
      }
    }
    if(!midnight){
      const noonUtc = new Date(`${dateKey}T12:00:00Z`);
      midnight = noonUtc;
    }
    return {start:midnight.getTime()-6*3600000, morningStart:midnight.getTime()+3*3600000, end:midnight.getTime()+8*3600000, midnight:midnight.getTime()};
  }
  async function fetchJson(url, attempt){
    const opts = {};
    let timer = null;
    if(typeof AbortController !== "undefined"){
      const ctl = new AbortController(); opts.signal = ctl.signal;
      timer = setTimeout(()=>ctl.abort(), 8000);
    }
    try{
      const res = await fetch(url, opts);
      if(timer) clearTimeout(timer);
      if(!res.ok){ const err = new Error(`Request failed (${res.status}) for ${new URL(url).hostname}`); err.status = res.status; throw err; }
      return await res.json();
    }catch(err){
      if(timer) clearTimeout(timer);
      const retryable = !err.status || err.status >= 500;
      if(attempt || !retryable) throw err;
      await new Promise(resolve=>setTimeout(resolve,1200));
      return fetchJson(url, 1);
    }
  }
  async function loadNwsForecast(place){
    const points = await fetchJson(`https://api.weather.gov/points/${place.lat},${place.lon}`);
    const props = points.properties || {};
    if(!props.forecastGridData || !props.forecastHourly) throw new Error("The National Weather Service does not provide a forecast grid for that location.");
    const [grid, hourly, alertsData] = await Promise.all([
      fetchJson(props.forecastGridData),
      fetchJson(props.forecastHourly),
      fetchJson(`https://api.weather.gov/alerts/active?point=${place.lat},${place.lon}`).catch(()=>({features:[]}))
    ]);
    const gp = grid.properties || {};
    return {
      gp,
      periods: (hourly.properties && hourly.properties.periods) || [],
      alerts: (alertsData.features || []).map(f=>({event:f.properties && f.properties.event, headline:f.properties && f.properties.headline, web:f.properties && f.properties.web, id:f.id})),
      timeZone: props.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
      office: props.forecastOffice || null,
      updated: gp.updateTime || (hourly.properties && hourly.properties.generatedAt) || null,
      source: "National Weather Service"
    };
  }
  // Fallback when api.weather.gov is unreachable from the visitor's network.
  // Open-Meteo hourly snowfall is in cm; convert to mm so the same grid
  // math (mm -> inches) and scoring apply unchanged. No ice/alert data.
  async function loadOpenMeteoForecast(place, dateKey){
    const today = new Date(); today.setHours(0,0,0,0);
    const selected = new Date(`${dateKey}T12:00:00`);
    const daysNeeded = Math.round((selected - today)/86400000) + 2;
    const forecastDays = clamp(daysNeeded, 2, 16);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&hourly=snowfall,temperature_2m,wind_speed_10m&timezone=auto&forecast_days=${forecastDays}`;
    const data = await fetchJson(url);
    const h = (data && data.hourly) || {};
    const times = h.time || [];
    if(!times.length) throw new Error("No Open-Meteo data");
    const offset = (data.utc_offset_seconds || 0)*1000;
    const series = (arr, scale)=>{
      const out = [];
      times.forEach((t,i)=>{
        const v = arr ? arr[i] : null;
        if(v == null) return;
        const ms = Date.parse(`${t}Z`) - offset;
        if(!Number.isFinite(ms)) return;
        out.push({validTime:`${new Date(ms).toISOString()}/PT1H`, value:Number(v)*scale});
      });
      return {values:out};
    };
    const gp = {
      snowfallAmount: series(h.snowfall, 10),
      iceAccumulation: {values:[]},
      temperature: series(h.temperature_2m, 1),
      windSpeed: series(h.wind_speed_10m, 1),
      probabilityOfPrecipitation: {values:[]}
    };
    if(!gp.snowfallAmount.values.length) throw new Error("No Open-Meteo snowfall data");
    const periods = times.map(t=>{
      const ms = Date.parse(`${t}Z`) - offset;
      return Number.isFinite(ms) ? {startTime:new Date(ms).toISOString()} : null;
    }).filter(Boolean);
    return {
      gp,
      periods,
      alerts: [],
      timeZone: data.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
      office: null,
      updated: null,
      source: "Open-Meteo fallback"
    };
  }
  async function loadForecast(place, dateKey){
    try{
      return await loadNwsForecast(place);
    }catch(nwsErr){
      try{
        return await loadOpenMeteoForecast(place, dateKey);
      }catch(omErr){
        throw new Error("Both forecast feeds (National Weather Service and Open-Meteo) could not be reached from this network.");
      }
    }
  }
  async function geocode(query){
    const q = query.trim();
    if(/^\d{5}(-\d{4})?$/.test(q)){
      const zip = q.slice(0,5);
      try{
        const data = await fetchJson(`https://api.zippopotam.us/us/${zip}`);
        const place = data.places && data.places[0];
        if(place) return {lat:Number(place.latitude),lon:Number(place.longitude),name:place["place name"],state:place["state abbreviation"],country:"United States",label:`${place["place name"]}, ${place["state abbreviation"]} ${zip}`};
      }catch(e){ /* fall through to the Open-Meteo fallback below */ }
      const fb = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(zip)}&count=5&language=en&format=json&countryCode=US`).catch(()=>null);
      const fr = fb && (fb.results || []).find(r => r.country_code === "US");
      if(fr) return {lat:fr.latitude,lon:fr.longitude,name:fr.name,state:fr.admin1_code || "",country:fr.country,label:`${fr.name}${fr.admin1_code ? ", "+fr.admin1_code : ""} ${zip}`};
      throw new Error("That ZIP code could not be resolved.");
    }
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=en&format=json&countryCode=US`;
    const data = await fetchJson(url);
    const results = (data.results || []).filter(r => r.country_code === "US");
    if(!results.length) throw new Error("That US location could not be resolved. Try a ZIP code or City, ST.");
    const r = results[0];
    return {lat:r.latitude,lon:r.longitude,name:r.name,state:r.admin1_code || "",country:r.country,label:`${r.name}${r.admin1_code ? ", "+r.admin1_code : ""}`};
  }
  function formatDateOption(date){
    return date.toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"});
  }
  function dateKeyFromLocal(date){
    const y=date.getFullYear(); const m=String(date.getMonth()+1).padStart(2,"0"); const d=String(date.getDate()).padStart(2,"0"); return `${y}-${m}-${d}`;
  }
  function init(){
    const form = document.getElementById("snow-form");
    if(!form) return;
    const dateSelect = document.getElementById("school-date");
    const today = new Date(); today.setHours(0,0,0,0);
    let added = 0;
    for(let i=0;i<10 && added<7;i++){
      const d = new Date(today); d.setDate(today.getDate()+i);
      const day = d.getDay(); if(day === 0 || day === 6) continue;
      const opt = document.createElement("option"); opt.value = dateKeyFromLocal(d); opt.textContent = `${formatDateOption(d)}${added===0 && i===0 ? " (today)" : added===0 ? " (next school day)" : ""}`; dateSelect.appendChild(opt); added++;
    }
    const result = document.getElementById("result");
    const status = document.getElementById("status");
    const button = document.getElementById("calculate");
    form.addEventListener("submit", async (event)=>{
      event.preventDefault();
      const locationText = document.getElementById("location").value.trim();
      const dateKey = dateSelect.value;
      const schoolLevel = document.getElementById("school-level").value;
      if(!locationText){ status.textContent = "Enter a ZIP code or City, ST first."; return; }
      button.disabled = true; status.textContent = "Checking the official National Weather Service forecast…"; result.hidden = true;
      try{
        const place = await geocode(locationText);
        const forecast = await loadForecast(place, dateKey);
        const timeZone = forecast.timeZone;
        const win = windowForDate(forecast.periods,dateKey,timeZone);
        const gp = forecast.gp;
        const snowMm = sumGridAmount(gp.snowfallAmount && gp.snowfallAmount.values, win.start, win.end);
        if(!snowMm.found) throw new Error(`Forecast snowfall data is unavailable for the selected school date from the ${forecast.source} feed.`);
        const morningSnowMm = sumGridAmount(gp.snowfallAmount && gp.snowfallAmount.values, win.morningStart, win.end);
        const iceMm = sumGridAmount(gp.iceAccumulation && gp.iceAccumulation.values, win.start, win.end);
        const tempC = extremeGridValue(gp.temperature && gp.temperature.values, win.morningStart, win.end, "min");
        const windKmh = extremeGridValue(gp.windSpeed && gp.windSpeed.values, win.start, win.end, "max");
        const pop = extremeGridValue(gp.probabilityOfPrecipitation && gp.probabilityOfPrecipitation.values, win.start, win.end, "max");
        const alerts = forecast.alerts;
        const selected = new Date(`${dateKey}T12:00:00`);
        const estimate = scoreEstimate({
          snowInches:snowMm.value/25.4,
          morningSnowInches:morningSnowMm.value/25.4,
          iceInches:iceMm.value/25.4,
          minTempF: tempC == null ? 32 : tempC*9/5+32,
          windMph: windKmh == null ? 0 : windKmh*0.621371,
          precipChance: pop == null ? 0 : pop,
          alerts,
          state: place.state,
          schoolLevel,
          isWeekend: selected.getDay()===0 || selected.getDay()===6,
          leadHours: Math.max(0,(win.end-Date.now())/3600000),
          dataComplete: snowMm.found,
          sourceLabel: forecast.source
        });
        const updated = forecast.updated || new Date().toISOString();
        const updatedText = new Date(updated).toLocaleString("en-US",{timeZone,month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
        const forecastUrl = `https://forecast.weather.gov/MapClick.php?lat=${place.lat}&lon=${place.lon}`;
        document.getElementById("score").textContent = `${estimate.score}%`;
        const badge = document.getElementById("badge"); badge.textContent = `${estimate.label} estimate`; badge.className = `badge ${estimate.label.toLowerCase().replace(" ","-")}`;
        document.getElementById("meter-fill").style.width = `${estimate.score}%`;
        document.getElementById("result-title").textContent = `Estimated chance for ${place.label}`;
        const sourceText = forecast.source === "Open-Meteo fallback"
          ? "Data source: Open-Meteo fallback — ice/alert data unavailable"
          : `Data source: National Weather Service${forecast.office ? ` · NWS office: ${forecast.office}` : ""}`;
        document.getElementById("result-meta").innerHTML = `School date: <strong>${selected.toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"})}</strong> · ${sourceText} · Data updated: ${updatedText} · Confidence: ${estimate.confidence}`;
        document.getElementById("snow-metric").textContent = `${round1(snowMm.value/25.4)} in`;
        document.getElementById("ice-metric").textContent = forecast.source === "Open-Meteo fallback" ? "—" : `${round1(iceMm.value/25.4)} in`;
        document.getElementById("temp-metric").textContent = tempC == null ? "—" : `${Math.round(tempC*9/5+32)}°F`;
        document.getElementById("wind-metric").textContent = windKmh == null ? "—" : `${Math.round(windKmh*0.621371)} mph`;
        document.getElementById("pop-metric").textContent = pop == null ? "—" : `${Math.round(pop)}%`;
        document.getElementById("threshold-metric").textContent = `${estimate.threshold.inches} in`;
        document.getElementById("factors").innerHTML = estimate.factors.map(f=>`<li>${f}</li>`).join("");
        const alertBox = document.getElementById("alerts");
        const relevant = alerts.filter(a=>ALERT_WEIGHTS.some(([pattern])=>pattern.test(a.event||"")));
        alertBox.innerHTML = relevant.length ? relevant.map(a=>`<div class="alert"><strong>${a.event}</strong><br>${a.headline || "See the official alert for details."} ${a.web ? `<a href="${a.web}" rel="noopener">Official alert</a>` : ""}</div>`).join("") : forecast.source === "Open-Meteo fallback" ? `<p class="small">Ice and active-alert data are unavailable from the Open-Meteo fallback source, so this estimate uses snowfall, temperature, and wind only. Check <a href="https://www.weather.gov/" rel="noopener">weather.gov</a> for official alerts.</p>` : `<p class="small">No active NWS winter storm, ice, blizzard, or wind-chill alert was returned for this point.</p>`;
        document.getElementById("official-links").innerHTML = `<a href="${forecastUrl}" rel="noopener">Official NWS forecast for this location</a> · <a href="https://www.weather.gov/" rel="noopener">weather.gov</a>`;
        document.getElementById("threshold-note").textContent = estimate.threshold.note;
        status.textContent = forecast.source === "Open-Meteo fallback" ? "Estimate ready (Open-Meteo fallback — National Weather Service feed unreachable). This is not an official school announcement." : "Estimate ready. This is not an official school announcement.";
        result.hidden = false;
      }catch(err){
        const msg = String(err.message || "");
        const friendly = /could not be resolved|Request failed/i.test(msg)
          ? "That location could not be resolved. Check the ZIP code or City, ST and try again."
          : msg;
        status.innerHTML = `<span class="alert error" style="display:block">We could not calculate a reliable estimate: ${friendly} If the problem continues, use the official National Weather Service forecast at <a href="https://www.weather.gov/">weather.gov</a>.</span>`;
      }finally{ button.disabled = false; }
    });
  }
  if(typeof document !== "undefined") document.addEventListener("DOMContentLoaded", init);
  if(typeof module !== "undefined" && module.exports) module.exports = {scoreEstimate,thresholdForState,sumGridAmount,windowForDate,geocode,loadForecast,loadNwsForecast,loadOpenMeteoForecast,fetchJson};
})();
