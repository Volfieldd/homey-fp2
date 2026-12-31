# FP2 Advanced 0.4.0

Fork of [Aqara FP2 - Solo](https://github.com/DrChip666/com.aqara.fp2) by Morten B. MPL-2.0. Unknown presence marks a device unavailable unless occupancy is confirmed. Failed unpairing retains local keys. Use a separate unpaired FP2. Run npm ci, npm test and homey app install.

Homey Pro app for the Aqara FP2 mmWave presence sensor. It connects locally over HomeKit (HAP over IP), so no cloud and no Apple device are needed.

## Features

- **Presence Sensor FP2** (driver `fp2`): the FP2 itself, with overall presence (any zone occupied) and light level in lux. Added with the HomeKit code.
- **FP2 Zone** (driver `fp2_zone`): every zone set up in the Aqara Home app can be added as its own device, renamed, placed in its own room and used with Homey's built-in Flow cards. No code needed; zones added later in the Aqara app show up when you add FP2 Zone devices again.
- One shared HomeKit connection per FP2 (`lib/Fp2Hub.js`), with automatic discovery, reconnect and repair from any device
- Deleting the last device of an FP2 releases its HomeKit pairing, so it can be added again without a reset
- Diagnostics log in the app settings (`lib/DiagLog.js`, `settings/index.html`): the last 300 events from discovery, pairing and the connection, with socket error codes. Users can copy it and paste it into a message

## Requirements

Homey Pro with Homey 12.9.0 or newer, on the same network as the FP2. The FP2 can only have one HomeKit controller at a time, so it must not be paired with Apple Home or another HomeKit app.

## Development

```
npm install
homey app run
```

Do not use `homey app run --clean` while FP2 devices are paired: it deletes the HomeKit keys on Homey, but the FP2 keeps the pairing and then needs a reset before it can be added again.

`hap-controller` pulls in a Bluetooth module with a native build that fails on Homey. This app only uses IP, so `package.json` overrides it with an empty stub in `lib/noble-stub`, and `.npmrc` sets `install-links=true` so the stub is copied instead of symlinked (symlinks fail in the Homey build on Windows).

## Credits

HomeKit communication uses [hap-controller](https://github.com/Apollon77/hap-controller-node) (MPL-2.0).

Not affiliated with or endorsed by Aqara.

## 0.2.0 — Suivi local

Lecture de contrôle toutes les 60 s (30 à 300 s dans les réglages du capteur principal).
La présence reste événementielle. Les écarts comptent les zones corrigées par lecture, sans prouver une perte réseau.
Une lecture incomplète ou dépassant 15 s déclenche une reconnexion. L’âge de lecture et les durées sont actualisés toutes les 15 s.
Les compteurs repartent à zéro à la création du hub. Les durées en minutes sont interrompues à la perte de données.
Dans Historian, collecter aussi @available pour distinguer une dernière valeur mémorisée d’une observation valide.
Pour choisir une zone globale, comparer les zones en se déplaçant puis saisir son identifiant HAP (ex. 1_2) dans les réglages du capteur.
Les identifiants sont listés dans le journal à la connexion. Laisser vide pour agréger toutes les zones.
Ne jamais utiliser --clean pour une mise à jour.

## 0.3.0 — Transitions et comparaison des capteurs

Chaque appareil principal et chaque zone acceptent la carte « Rapporter une observation externe ».
La comparaison est locale et facultative. Aucune permission de lecture générale des appareils.
Les observations externes ne changent jamais alarm_motion et ne commandent aucun éclairage.

1. Sélectionner la zone globale native dans les paramètres du FP2 principal si elle est exposée.
   Elle est exclue du comptage et des transitions. À défaut tous les services sont comptés,
   ce qui peut inclure la pièce entière. Les identifiants sont dans le journal de connexion.
2. Sur un Flow de présence du FP300, envoyer Présence à la cible FP2 couvrant le même espace,
   avec un nom de source stable (ex. FP300-bureau). Faire de même pour Absence.
   Envoyer Indisponible si le témoin décroche. Toutes les deux minutes, renouveler la valeur
   uniquement si le capteur est disponible et son état fiable. Validité par défaut 5 minutes.
   Un PIR peut envoyer Présence sur mouvement. Ne pas utiliser son silence comme preuve d’absence.
3. Utiliser « Une présence devient suspecte » pour notifier. Par défaut, il faut 20 minutes
   d’occupation stable avec une absence externe valide en continu et aucune confirmation positive.
   Un changement de zones, une coupure, une confirmation ou une expiration interrompt ce délai.
   Évaluation sur événement et toutes les 15 secondes. Les durées et compteurs sont en mémoire.
4. « Transition entre zones » fournit les identifiants from et to sur le capteur principal.
   Passage direct ou intervalle vide de 12 s maximum par défaut. Les états inconnus ou multiples
   interrompent le suivi. Une transition décrit des états observés, sans identifier une personne.
   Une correction périodique peut aussi révéler un changement.

Historian peut collecter measure_occupied_zones et measure_transitions sur le principal,
alarm_confirmed, alarm_disagreement et alarm_ghost_presence sur chaque appareil, avec @available
et alarm_stale. Sans témoin actif, les trois indicateurs de comparaison sont faux.

## 0.4.0 — Module Historian Analyst pour Unraid

Lancer bash deploy.sh avec le SHA complet de la version. Le module analyst/fp2.py utilise
l’image du conteneur historian-analyst-mimic, son client watch.connect et son volume de lecture
historian-analyst-mimic-key-v1 monté en lecture seule. Aucun changement dans les tâches existantes.
Le client utilise l’URL Historian configurée dans watch.py. Aucun envoi vers GitHub ni commande Homey.
Unraid conserve le dossier release utilisé par le conteneur. Ne pas supprimer ce dossier en service.

Le rapport /mnt/user/appdata/historian-analyst/state/fp2/rapport.json est recalculé toutes les heures
sur 28 jours, avec relecture de la dernière heure. Consulter health.json pour vérifier la fraîcheur.
Le premier calcul peut nécessiter plusieurs minutes. Si status vaut aucune_zone_collectee, vérifier
la collecte des capacités FP2, notamment alarm_motion, measure_presence_duration, measure_absence_duration,
alarm_reference_active, alarm_ghost_presence, alarm_confirmed, alarm_disagreement, @available et alarm_stale
(sur le principal). Les séries sans événements figurent dans missing. Les silences non signalés
et les historiques incomplets peuvent biaiser les résultats. Un appareil principal reste séparé des zones.
Une zone est reconnue par la paire de capacités de durée ou alarm_ghost_presence.

La médiane et le P95 portent sur les épisodes complets. Les tranches de quatre heures utilisent
l’heure de début à Paris et distinguent semaine et week-end. Le seuil de durée vaut le maximum
entre 10 minutes et 1,5 × P95, à partir de 12 épisodes antérieurs (repli sur la zone entière).
Un créneau inédit après 30 épisodes est marqué rare. Les atypies seules ne prouvent pas une erreur.
Une suspicion FP2 ou une atypie avec contradiction donne a_verifier en l’absence de corroboration.
Ces cas restent hors profil. Une confirmation positive au cours de l’épisode ne valide pas toute sa durée.
La corrélation nécessite les Flows de la 0.3.0. Les observations sont liées à la cible du Flow.
Une indication vraie déjà active en début d’épisode peut manquer si elle ne change pas pendant celui-ci.

Pour qualifier un épisode, créer labels.json dans le même dossier que le rapport, lisible par UID 1000,
avec les identifiants de zones et start_ms exacts du rapport, par exemple
{"id-appareil":{"1798700000000":"faux_positif","1798705000000":"presence"}}.
Les labels seront appliqués au calcul suivant. Les données restent locales, ne pas publier ce dossier.
