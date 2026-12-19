function openCalendarImport({ tool, make, button, eventFields, category, dates, timing, option, toolHeader, ask, feedback, dirty, busy, categories }) {
  const states = { new: "Neu", duplicate: "Bereits vorhanden", changed: "Möglicherweise geändert", conflict: "Konflikt", invalid: "Ungültig" };
  let inputText = "", preview, working = false;
  const intro = make("section", "", "calendar-import-input");
  const historyList = make("div", "", "calendar-import-history");
  const heading = () => toolHeader("Schultermine importieren");
  const controls = make("div", "", "calendar-editor-actions");
  const textarea = make("textarea");
  textarea.rows = 10;
  textarea.maxLength = 24576;
  textarea.placeholder = "| Uhrzeit | Ereignis |";
  const label = make("label", "Kopierte Terminliste oder JSON-Datei", "calendar-field");
  label.append(textarea);
  const indicator = make("small", "0 / 24 KiB", "calendar-import-size");
  const help = make("ol", "", "calendar-import-help");
  const portal = make("a", "Schülerportal öffnen");
  portal.href = "https://schueler.schule-infoportal.de/";
  portal.target = "_blank";
  portal.rel = "noopener noreferrer";
  const first = make("li");
  first.append(portal);
  help.append(first, ...["Terminübersicht aufrufen und Listenansicht „L“ auswählen.",
    "Terminliste markieren, kopieren und hier einfügen.",
    "Vorschau erstellen und die Termine der 8c einzeln prüfen."].map((line) => make("li", line)));
  const privacy = make("p", "Füge nur zur Weitergabe freigegebene Termine ein. Lass Noten, individuelle Abwesenheiten und private Nachrichten weg.", "calendar-empty");
  const fileLabel = make("label", "JSON-Datei auswählen", "calendar-control calendar-file");
  const file = make("input");
  file.type = "file";
  file.accept = ".json,application/json";
  fileLabel.append(file);
  const create = button("Vorschau erstellen", () => void runPreview(), "calendar-control calendar-primary");
  controls.append(fileLabel, create);
  intro.append(help, label, indicator, privacy, controls);

  function syncLength() {
    inputText = textarea.value;
    const bytes = new TextEncoder().encode(inputText).length;
    indicator.textContent = Math.ceil(bytes / 1024) + " / 24 KiB";
    create.disabled = working || !inputText.trim() || bytes > 24576;
    dirty(Boolean(inputText.trim()));
  }
  textarea.addEventListener("input", syncLength);
  file.addEventListener("change", async () => {
    const chosen = file.files[0];
    if (!chosen) return;
    if (chosen.size > 24576) { feedback("Die Datei darf höchstens 24 KiB enthalten."); file.value = ""; return; }
    try { textarea.value = await chosen.text(); syncLength(); feedback(); }
    catch { feedback("Die Datei konnte nicht gelesen werden."); }
    finally { file.value = ""; }
  });
  async function history() {
    const data = await ask("calendarImportHistory");
    if (!historyList.isConnected) return;
    historyList.replaceChildren(make("h3", "Importverlauf"));
    if (data.error) { historyList.append(make("p", data.error, "calendar-empty")); return; }
    if (!data.batches.length) historyList.append(make("p", "Es wurden noch keine Schultermine importiert.", "calendar-empty"));
    const dateFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" });
    for (const batch of data.batches) {
      const row = make("p");
      row.append(make("strong", dateFormat.format(new Date(batch.at)) + " · " + (batch.admin || "Admin")),
        make("span", batch.result.created + " neu · " + batch.result.updated + " aktualisiert · " + batch.result.duplicates + " Duplikate"));
      historyList.append(row);
    }
  }
  function showInput() {
    tool.replaceChildren(heading(), intro, historyList);
    syncLength();
    textarea.focus({ preventScroll: true });
    void history();
  }
  async function runPreview() {
    if (working) return;
    feedback();
    working = true;
    create.disabled = true;
    create.textContent = "Liste wird geprüft …";
    const result = await ask("calendarImportPreview", { text: inputText });
    working = false;
    create.textContent = "Vorschau erstellen";
    if (!intro.isConnected) return;
    syncLength();
    if (result.error) { feedback(result.error); return; }
    preview = result;
    showPreview();
  }
  function showPreview() {
    const main = make("section", "", "calendar-import-preview");
    const filters = make("div", "", "calendar-import-filters");
    const search = make("input");
    search.type = "search";
    search.placeholder = "Titel suchen";
    search.setAttribute("aria-label", "Importtitel suchen");
    const filter = make("select");
    filter.setAttribute("aria-label", "Importkategorie filtern");
    filter.append(option("", "Alle Kategorien"), ...Object.keys(categories).map((id) => option(id, category(id)[0])));
    filters.append(search, filter);
    const selection = make("div", "", "calendar-import-selection");
    const list = make("div", "", "calendar-import-list");
    const footer = make("div", "", "calendar-import-confirm");
    const stats = make("p", "", "calendar-import-stats");
    stats.setAttribute("role", "status");
    let workingNow = false;
    const agree = make("input");
    agree.type = "checkbox";
    const approval = make("label", "", "calendar-import-approval");
    approval.append(agree, make("span", "Ich habe die Auswahl geprüft und darf diese Termine für die 8c veröffentlichen."));
    const commit = button("Auswahl verbindlich importieren", () => void confirmSelection(), "calendar-control calendar-primary");
    footer.append(stats, approval, commit);
    const items = preview.rows.map((row) => {
      const article = make("article", "", "calendar-import-row");
      article.dataset.status = row.status;
      const meta = make("div", "", "calendar-import-copy");
      const badge = make("span", states[row.status], "calendar-import-state");
      if (!row.entry) {
        meta.append(make("strong", "Zeile " + row.line), make("small", row.error));
        article.append(meta, badge);
        return { row, article };
      }
      const { entry } = row;
      const choose = make("input");
      choose.type = "checkbox";
      choose.disabled = row.status === "duplicate";
      choose.setAttribute("aria-label", entry.title + " auswählen");
      choose.addEventListener("change", () => { dirty(true); updateCounts(); });
      meta.append(make("strong", entry.title), make("small", dates(entry) + " · " + timing(entry) + " · " + category(entry.category)[0]));
      if (row.lastLine) meta.append(make("small", "Zeilen " + row.line + "–" + row.lastLine + " · Zusammengefasster Zeitraum"));
      if (row.uncertainEnd && !row.warnings.some((warning) => warning.includes("Ferienende"))) meta.append(make("small", "Letzter Ferientag noch nicht vollständig bestätigt."));
      for (const hint of row.warnings) meta.append(make("small", hint, "calendar-import-hint"));
      article.append(choose, meta, badge);
      if (row.status === "duplicate") return { row, article };
      let action;
      if (["changed", "conflict"].includes(row.status)) {
        const label = make("label", "Zuordnung bestätigen", "calendar-field");
        action = make("select");
        action.append(option("", "Bitte auswählen"), option("create", "Als eigenen Termin hinzufügen"));
        for (const candidate of row.matches) if (candidate.importable) {
          action.append(option(candidate.id, "Aktualisieren · " + candidate.title + " · " + dates(candidate) + (candidate.time ? " · " + candidate.time : "")));
        }
        action.addEventListener("change", () => { dirty(true); updateCounts(); });
        label.append(action);
        meta.append(label);
      }
      const editor = make("details", "", "calendar-import-edit");
      editor.append(make("summary", "Termin bearbeiten"));
      let fields, edited = false;
      editor.addEventListener("toggle", () => {
        if (!editor.open || fields) return;
        fields = eventFields(entry, true);
        fields.grid.addEventListener("input", () => { edited = true; dirty(true); });
        editor.append(fields.grid);
      });
      meta.append(editor);
      return { row, article, choose, action, changes: () => edited ? fields.read() : undefined,
        validate: () => !edited || [...fields.grid.querySelectorAll("input, select, textarea")].every((field) => field.reportValidity()) };
    });
    function filterRows() {
      const term = search.value.toLocaleLowerCase("de").trim();
      for (const { row, article } of items) {
        article.hidden = Boolean((filter.value && filter.value !== row.entry?.category) ||
          (term && !row.entry?.title.toLocaleLowerCase("de").includes(term)));
      }
    }
    function bulk(method) {
      for (const { row, choose } of items) if (choose) {
        choose.checked = method !== "none" && row.warnings.length === 0 && (method === "all" || row.status === "new");
      }
      dirty(true);
      updateCounts();
    }
    const all = button("Alle eindeutigen auswählen", () => bulk("all"));
    const none = button("Alle abwählen", () => bulk("none"));
    const only = button("Nur neue auswählen", () => bulk("new"));
    all.title = "Termine mit Warnung oder unklarer Zuordnung einzeln prüfen";
    selection.append(all, none, only);
    function counts() {
      const picked = items.filter(({ choose }) => choose?.checked);
      const invalid = items.filter(({ row }) => row.status === "invalid").length;
      const duplicates = items.filter(({ row }) => row.status === "duplicate").length;
      const create = picked.filter(({ action }) => !action || action.value === "create").length;
      const update = picked.filter(({ action }) => action?.value && action.value !== "create").length;
      const omitted = items.length - picked.length - invalid - duplicates;
      return { picked, create, update, invalid, duplicates, omitted, unresolved: picked.length - create - update };
    }
    function updateCounts() {
      const data = counts();
      stats.textContent = data.create + " neu · " + data.update + " Aktualisierungen · " + data.duplicates +
        " Duplikate · " + data.omitted + " nicht ausgewählt · " + data.invalid + " fehlerhaft" +
        (data.unresolved ? " · " + data.unresolved + " ohne Zuordnung" : "");
      commit.disabled = workingNow || !agree.checked || Boolean(data.unresolved) || !(data.picked.length || data.duplicates);
    }
    async function confirmSelection() {
      if (workingNow || !agree.checked) return;
      const data = counts();
      if (data.unresolved || data.picked.some(({ validate }) => !validate())) { feedback("Prüfe die ausgewählten Termine und Zuordnungen."); return; }
      const choices = data.picked.map(({ row, action, changes }) => ({
        index: row.index, action: action?.value && action.value !== "create" ? "update" : "create",
        ...(action?.value && action.value !== "create" && { target: action.value }), edits: changes(),
      }));
      if (new TextEncoder().encode(JSON.stringify(choices)).length > 24576) {
        feedback("Die Änderungen sind zu umfangreich. Verteile sie auf mehrere Importe.");
        return;
      }
      workingNow = true;
      busy(true);
      feedback();
      updateCounts();
      commit.textContent = "Auswahl wird gespeichert …";
      const result = await ask("calendarImportConfirm", { token: preview.token, choices, confirm: true });
      workingNow = false;
      busy(false);
      if (!main.isConnected) return;
      commit.textContent = "Auswahl verbindlich importieren";
      updateCounts();
      if (result.error) { feedback(result.error); return; }
      dirty(false);
      inputText = textarea.value = "";
      showResult(result);
    }
    agree.addEventListener("change", updateCounts);
    search.addEventListener("input", filterRows);
    filter.addEventListener("change", filterRows);
    list.append(...items.map(({ article }) => article));
    main.append(make("h3", "Importvorschau"), filters, selection,
      make("p", "Prüfe Warnungen und unklare Zuordnungen einzeln. Bereits vorhandene Termine werden übersprungen.", "calendar-empty"), list, footer);
    tool.replaceChildren(heading(), button("Eingabe bearbeiten", showInput), main);
    window.scrollTo(0, 0);
    search.focus({ preventScroll: true });
    updateCounts();
  }
  function showResult(result) {
    const section = make("section", "", "calendar-import-result");
    const title = make("h3", "Importergebnis");
    title.tabIndex = -1;
    section.append(title, make("p", result.created + " neu gespeichert · " + result.updated + " aktualisiert · " + result.duplicates +
      " Duplikate übersprungen · " + result.omitted + " nicht ausgewählt · " + result.invalid + " fehlerhaft"));
    if (result.replay) section.append(make("p", "Dieses Ergebnis wurde bereits gespeichert."));
    for (const item of result.skipped || []) section.append(make("p", "Zeile " + item.line + " · " + item.reason));
    section.append(button("Weitere Liste importieren", showInput));
    tool.replaceChildren(heading(), section, historyList);
    window.scrollTo(0, 0);
    title.focus({ preventScroll: true });
    void history();
  }
  showInput();
}
