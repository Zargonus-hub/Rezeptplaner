# Online-Rezepte

Alle Rezepte in diesem Ordner erscheinen in der App unter **Rezepte → Online** und lassen sich dort suchen und in die eigene Rezeptsammlung auf dem Gerät übernehmen.

## Neues Online-Rezept hinzufügen

1. In der App ein Rezept öffnen, **Teilen → Als Rezeptdatei teilen** und die Datei speichern (`.json` oder `.txt`).
2. Auf GitHub diesen Ordner `rezepte` öffnen, **Add file → Upload files**, Datei hineinziehen, **Commit changes**.
3. Nach etwa einer Minute baut die GitHub Action den Katalog (`index.json`, Bilder in `img/`) neu. Danach ist das Rezept in der App sichtbar.

Zum Entfernen die Rezeptdatei hier löschen. `index.json` und `img/` nicht von Hand bearbeiten, sie werden automatisch erzeugt.
