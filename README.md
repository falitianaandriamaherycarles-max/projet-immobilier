# projet-immobilier

Pipeline MLOps de bout en bout pour prédire le prix d'un bien immobilier à
partir des données **DVF** (Demandes de Valeurs Foncières), publiées en open
data par la DGFiP sur [data.gouv.fr](https://www.data.gouv.fr/fr/datasets/demandes-de-valeurs-foncieres/).

```
Données DVF → DVC (versioning, remote Google Drive) → scikit-learn (entraînement)
     → MLflow (tracking) → FastAPI (API) → GitHub Actions (CI) → Modal (déploiement)
     → Evidently AI (monitoring) → boucle de feedback vers l'entraînement
```

## Sommaire

1. [Architecture](#architecture)
2. [Démarrage rapide](#démarrage-rapide)
3. [Pipeline de données](#pipeline-de-données)
4. [DVC : remote Google Drive](#dvc--remote-google-drive)
5. [Entraînement & tracking MLflow](#entraînement--tracking-mlflow)
6. [API](#api)
7. [Tests (local et Google Colab)](#tests-local-et-google-colab)
8. [Déploiement sur Modal](#déploiement-sur-modal)
9. [Services déployés et liens](#services-déployés-et-liens)
10. [Monitoring](#monitoring)
11. [Docker / docker-compose](#docker--docker-compose)
12. [CI/CD](#cicd)
13. [Structure du dépôt](#structure-du-dépôt)

## Architecture

| Étape | Outil | Rôle |
|---|---|---|
| 1. Entraînement | scikit-learn, DVC, MLflow | Entraîne le modèle, versionne données/modèle, trace les runs |
| 2. Stockage des artefacts | DVC + Google Drive | Remote DVC : données et modèle versionnés dans un dossier Drive |
| 3. Code & API | FastAPI, Evidently AI | Sert le modèle via une API REST, valide qualité données/modèle |
| 4. CI | GitHub Actions | Lint et tests à chaque push |
| 5. Déploiement | **Modal** | Héberge l'API, le rapport de monitoring et (option) MLflow, en serverless |
| 6. Monitoring | Evidently AI | Détecte la dérive des données/du modèle, boucle vers l'étape 1 |

## Démarrage rapide

```bash
git clone https://github.com/falitianaandriamaherycarles-max/projet-immobilier.git
cd projet-immobilier
python -m venv .venv
source .venv/bin/activate        # Windows : .venv\Scripts\activate
pip install -r requirements.txt
```

Pipeline complet (ingestion → prétraitement → features → entraînement → évaluation) :

```bash
# Terminal 1 : serveur MLflow (requis par l'entraînement)
mlflow ui --backend-store-uri ./mlruns --port 5000

# Terminal 2 : pipeline reproductible par DVC
dvc repro
```

Ou sans DVC : `make pipeline`. Lancer l'API en local : `make api` (http://localhost:8000/docs).

## Pipeline de données

Les données proviennent des fichiers DVF redistribués par data.gouv.fr /
Etalab, un CSV par département et par année :

```
https://files.data.gouv.fr/geo-dvf/latest/csv/{annee}/departements/{dept}.csv.gz
```

> Cette URL peut évoluer. En cas d'échec de téléchargement, vérifiez
> l'adresse courante sur la
> [page du jeu de données](https://www.data.gouv.fr/fr/datasets/demandes-de-valeurs-foncieres/)
> et mettez à jour `data.base_url` dans `configs/config.yaml`.

Les départements et années couverts sont configurables dans
`configs/config.yaml` (`data.departements`, `data.years`).

```bash
make ingest       # télécharge et consolide les CSV bruts -> data/raw/
make preprocess   # nettoyage, filtrage, prix au m² -> data/processed/
make features     # encodage, split train/test -> data/features/
```

## DVC : remote Google Drive

Les données et le modèle ne sont pas dans Git : DVC les versionne et les stocke dans
un dossier Google Drive (remote `storage`). Le graphe des étapes est décrit dans `dvc.yaml`
(`ingest → preprocess → build_features → train → evaluate`).

### 1. Configuration unique (une personne)

**Côté Google Cloud** (console.cloud.google.com) :

1. Créer un projet et activer **Google Drive API**
   (`https://console.cloud.google.com/apis/library/drive.googleapis.com`).
2. **Google Auth Platform → Audience** : type *Externe*, ajouter les adresses Gmail de l'équipe
   dans **Utilisateurs test**. Laisser l'application en mode *Testing*.
3. **Clients → Créer un ID client OAuth → type « Application de bureau »**. Noter l'**ID client**
   et le **code secret** (`GOCSPX-...`).
4. Partager le dossier Drive en **Éditeur** avec chaque membre de l'équipe.

> En mode *Testing*, le jeton d'autorisation expire au bout de 7 jours : refaire un
> `dvc pull` / `dvc push` en local le renouvelle. Les champs « page d'accueil »,
> « confidentialité » et « conditions » de l'écran de consentement peuvent rester vides.

**Côté projet** (dossier Drive : `https://drive.google.com/drive/folders/<ID>`) :

```bash
pip install -r requirements.txt

dvc remote modify storage url gdrive://<ID_DU_DOSSIER_DRIVE>
dvc remote modify --local storage gdrive_client_id <ID_CLIENT>
dvc remote modify --local storage gdrive_client_secret <SECRET>
dvc remote list
```

Les deux commandes `--local` écrivent dans `.dvc/config.local`, **non commité** (secrets).
Ne jamais commiter ce fichier.

### 2. Versionner et pousser (ordre des commandes)

```bash
dvc repro                 # exécute les étapes manquantes ou modifiées, produit dvc.lock
dvc status                # état du workspace par rapport à dvc.lock
dvc push                  # envoie données et modèle vers Google Drive
dvc status -c             # doit afficher : Cache and remote 'storage' are in sync

git add dvc.yaml dvc.lock .dvc/config .gitignore
git commit -m "chore: mise à jour des données/modèle (DVC)"
git push
```

Au premier `dvc push`, le navigateur s'ouvre pour autoriser l'accès. Si Google affiche
« application non validée » : **Paramètres avancés → Accéder à dvc-drive (non sécurisé)**.

### 3. Récupérer sur une autre machine

```bash
git clone https://github.com/falitianaandriamaherycarles-max/projet-immobilier.git
cd projet-immobilier
pip install -r requirements.txt

dvc remote modify --local storage gdrive_client_id <ID_CLIENT>
dvc remote modify --local storage gdrive_client_secret <SECRET>
dvc pull                  # tout récupérer
# ou seulement le modèle :
dvc pull models/model.pkl models/preprocessor.pkl
```

### Dépannage DVC

| Erreur | Cause / solution |
|---|---|
| `module 'lib' has no attribute 'GEN_EMAIL'` | Conflit pyOpenSSL/cryptography : `pip install --upgrade pyopenssl cryptography` |
| `403 access_denied` | Le compte Google n'est pas dans *Utilisateurs test*, ou n'a pas accès au dossier Drive |
| `401 invalid_client` | ID client ou secret faux dans `.dvc/config.local`, secret désactivé, ou client qui n'est pas de type « Application de bureau » |
| Échec de `dvc repro` à l'entraînement | Le serveur MLflow (port 5000) n'est pas lancé |

## Entraînement & tracking MLflow

```bash
make train        # entraîne un RandomForestRegressor, log params/metrics/modèle
make mlflow-ui    # http://localhost:5000
```

Les hyperparamètres sont dans `configs/model_params.yaml` : aucune
modification de code n'est nécessaire pour les ajuster.

Le modèle est à la fois :
- **loggé dans MLflow** (`mlflow.sklearn.log_model`, avec model registry),
- **sauvegardé localement** en `models/model.pkl` et `models/preprocessor.pkl`
  (versionnés par DVC, stockés sur Google Drive).

## API

```bash
make api
curl -X POST http://localhost:8000/predict \
  -H "Content-Type: application/json" \
  -d '{"surface_reelle_bati": 65, "type_local": "Appartement", "code_postal": "75015", "nombre_pieces_principales": 3}'
```

Documentation interactive : `http://localhost:8000/docs`.

## Tests (local et Google Colab)

Les tests utilisent des données synthétiques : ni DVC ni Drive ne sont nécessaires.

**En local :**

```bash
pip install -r requirements-test.txt
python -m pytest tests/ -v --cov=src --cov-report=term-missing
ruff check src tests
ruff format --check src tests
```

**Sur Google Colab :** ouvrir `notebooks/00_tests_colab.ipynb` dans Colab
(*Fichier → Ouvrir le notebook → GitHub*, ou importer le fichier), puis *Exécution → Tout exécuter*.
Il clone le dépôt, installe `requirements-test.txt`, lance `pytest` puis `ruff`.
Dépôt privé : ajouter un token GitHub dans les Secrets Colab sous le nom `GITHUB_TOKEN`.

## Déploiement sur Modal

L'API FastAPI est déployée sur [Modal](https://modal.com) avec le modèle embarqué.
Fichier : `deploy/modal_app.py`.

**Ce qui est déployé :** `src/` (API et inférence), `configs/`, et `models/model.pkl` +
`models/preprocessor.pkl`. Les données, MLflow, Evidently, Docker et DVC ne partent pas sur Modal.

### Étapes (depuis la racine du projet)

```bash
# 1. Avoir le modèle en local
dvc pull models/model.pkl models/preprocessor.pkl     # ou : dvc repro

# 2. Connecter votre machine à Modal (une seule fois)
pip install modal
modal setup
modal profile current

# 3. Tester avec une URL temporaire
modal serve deploy/modal_app.py
curl https://<url-temporaire>/health                   # doit contenir "model_loaded": true

# 4. Déployer
modal deploy deploy/modal_app.py
```

L'URL publique ressemble à `https://<workspace>--projet-immobilier-api-fastapi-app.modal.run`
(documentation interactive sur `/docs`). Logs et état : [modal.com/apps](https://modal.com/apps).

```bash
modal app list                       # applications déployées
modal app logs projet-immobilier-api # logs
modal app stop projet-immobilier-api # arrêter l'application
```

### Mettre à jour le modèle

```bash
dvc repro                            # ré-entraîner
dvc push                             # versionner sur Drive
modal deploy deploy/modal_app.py     # redéployer avec le nouveau modèle
```

### À savoir

- L'application se met en veille à zéro après 5 minutes sans appel : le premier appel suivant
  est plus lent (*cold start*).
- Toujours lancer les commandes `modal` depuis la **racine** du projet.
- Les versions de scikit-learn / pandas / numpy dans `modal_app.py` doivent correspondre à celles
  utilisées à l'entraînement (`pip list`), sinon le modèle ne se charge pas.
- L'URL est publique par défaut ; ajouter une clé d'API dans `src/api/main.py` pour la protéger.

## Services déployés et liens

Chaque service est une application Modal distincte, avec son fichier dans `deploy/`.
L'adresse suit le modèle `https://<workspace>--<application>-<fonction>.modal.run`,
où `<workspace>` est votre espace Modal (`modal profile current`). L'URL exacte est affichée
à la fin de `modal deploy`, et rappelée par `modal app list` ou sur [modal.com/apps](https://modal.com/apps).

| Service | Fichier de déploiement | Application Modal | Statut |
|---|---|---|---|
| **API de prédiction** (FastAPI) | `deploy/modal_app.py` | `projet-immobilier-api` | Principal |
| **Rapport de monitoring** (Evidently, HTML statique) | `deploy/modal_monitoring.py` | `projet-immobilier-monitoring` | Optionnel |
| **MLflow** (suivi des entraînements) | `deploy/modal_mlflow.py` | `projet-immobilier-mlflow` | Optionnel (sinon en local) |

### Liens de l'API

Base : `https://<workspace>--projet-immobilier-api-fastapi-app.modal.run`

| Lien | Contenu | Équivalent local |
|---|---|---|
| `<base>/` | Message d'accueil | `http://localhost:8000/` |
| `<base>/docs` | Documentation interactive Swagger (tester `/predict`) | `http://localhost:8000/docs` |
| `<base>/health` | État de l'API et du modèle (`model_loaded`) | `http://localhost:8000/health` |
| `<base>/predict` (POST) | Estimation de prix | `http://localhost:8000/predict` |

```bash
curl https://<workspace>--projet-immobilier-api-fastapi-app.modal.run/health
curl -X POST https://<workspace>--projet-immobilier-api-fastapi-app.modal.run/predict \
  -H "Content-Type: application/json" \
  -d '{"surface_reelle_bati": 65, "type_local": "Appartement", "code_postal": "75015", "nombre_pieces_principales": 3}'
```

### Liens du monitoring (Evidently)

Base : `https://<workspace>--projet-immobilier-monitoring-web.modal.run`

| Lien | Contenu | Équivalent local |
|---|---|---|
| `<base>/` | Redirige vers le rapport | `http://localhost:8050/` |
| `<base>/drift_report.html` | Rapport de dérive des données | `http://localhost:8050/drift_report.html` |
| `<base>/drift_report.json` | Résumé : part de colonnes en dérive | `http://localhost:8050/drift_report.json` |

Le rapport est **statique** : il est généré en local puis embarqué.

```bash
dvc pull                                  # données de référence (train/test)
make monitor                              # génère reports/drift_report.html
modal deploy deploy/modal_monitoring.py   # publie le rapport
```

### Liens de MLflow (optionnel)

Base : `https://<workspace>--projet-immobilier-mlflow-server.modal.run`

| Lien | Contenu | Équivalent local |
|---|---|---|
| `<base>/` | Interface MLflow : runs, métriques, modèles | `http://localhost:5000` |

Pour l'utiliser pendant l'entraînement, mettre cette adresse dans `mlflow.tracking_uri` de
`configs/config.yaml`. Données conservées sur le Volume Modal `mlflow-data`.
En local, `mlflow ui --backend-store-uri ./mlruns --port 5000` suffit.

### Voir ce qui est déployé

```bash
modal app list                                   # applications déployées et leurs URL
modal app logs projet-immobilier-api             # logs de l'API
modal app logs projet-immobilier-monitoring      # logs du monitoring
modal shell deploy/modal_monitoring.py           # shell dans le conteneur : ls -l /root/reports
modal volume ls mlflow-data                      # fichiers de MLflow (si déployé)
modal app stop projet-immobilier-api             # arrêter une application
```

Tableau de bord : [modal.com/apps](https://modal.com/apps) (logs, appels, historique des déploiements)
et [modal.com/storage](https://modal.com/storage) (Volumes).

### Mettre à jour chaque service

| Changement | Commandes |
|---|---|
| Nouveau modèle | `dvc repro` → `dvc push` → `modal deploy deploy/modal_app.py` |
| Nouveau rapport de dérive | `make monitor` → `modal deploy deploy/modal_monitoring.py` |
| Code de l'API modifié | `modal deploy deploy/modal_app.py` |

> **Sécurité :** ces adresses sont **publiques**. Le rapport contient des statistiques issues des
> données DVF et MLflow n'a pas d'authentification : ne diffusez ces liens qu'à des personnes de
> confiance, ou protégez-les (clé d'API dans `src/api/main.py`, `requires_proxy_auth=True` côté Modal).
> Les applications s'éteignent après 5 minutes sans appel : le premier accès est alors plus lent.

## Monitoring

```bash
make monitor
```

Génère `reports/drift_report.html` (Evidently AI), en comparant les données
d'entraînement (référence) aux données de production accumulées (courant).
Un dépassement du seuil `monitoring.drift_share_threshold`
(`configs/config.yaml`) signale qu'un ré-entraînement est recommandé : c'est
la boucle de feedback vers l'entraînement.

Pour le publier en ligne, voir [Services déployés et liens](#services-déployés-et-liens).

## Docker / docker-compose

```bash
make docker-build
make docker-up
```

Services exposés derrière Nginx sur `http://localhost:8080` :
- `/` → API de prédiction
- `/mlflow/` → interface MLflow
- `/monitoring/` → rapports Evidently AI

## CI/CD

- **`.github/workflows/ci.yml`** : lint (ruff) + tests (pytest) à chaque push.
- **`.github/workflows/cd.yml`** : build et push de l'image Docker sur GHCR après un CI réussi
  sur `main`, ou sur un tag `vX.Y.Z`. Le déploiement Modal se fait pour l'instant à la main
  (voir [Déploiement sur Modal](#déploiement-sur-modal)).
- **`.github/workflows/retrain.yml`** : pipeline complet planifié (chaque lundi) : ingestion,
  prétraitement, entraînement, évaluation, monitoring, versioning DVC.

> Pour automatiser le déploiement avec GitHub Actions, il faudra des secrets `MODAL_TOKEN_ID` et
> `MODAL_TOKEN_SECRET` (dashboard Modal → Settings → API Tokens), ainsi que les secrets DVC
> `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` et `GDRIVE_CREDENTIALS_DATA` pour que le CI puisse
> faire `dvc pull`.

## Structure du dépôt

```
projet-immobilier/
├── .github/workflows/     CI, CD, ré-entraînement planifié
├── .dvc/                  configuration DVC (remote Google Drive)
├── deploy/
│   ├── modal_app.py        API de prédiction sur Modal
│   ├── modal_monitoring.py rapport Evidently sur Modal (optionnel)
│   └── modal_mlflow.py     serveur MLflow sur Modal (optionnel)
├── notebooks/             exploration pas à pas + 00_tests_colab.ipynb
├── src/
│   ├── data/               ingestion + prétraitement
│   ├── features/           feature engineering
│   ├── models/             train / evaluate / predict
│   ├── api/                FastAPI (schemas, model_loader, main)
│   └── monitoring/         rapport de dérive Evidently
├── tests/                  tests unitaires (data, modèle, API)
├── docker/                 Dockerfiles (api, mlflow, evidently) + nginx.conf
├── configs/                config.yaml, model_params.yaml
├── data/                   raw / processed / features (versionné DVC)
├── models/                 model.pkl, preprocessor.pkl (versionné DVC)
├── reports/                rapports Evidently + métriques
├── dvc.yaml / dvc.lock     pipeline DVC
├── docker-compose.yml
├── Makefile
├── requirements.txt        dépendances complètes
├── requirements-test.txt   dépendances minimales pour les tests (Colab, CI rapide)
└── pyproject.toml
```

## Licence des données

Les données DVF sont publiées sous
[Licence Ouverte / Open Licence](https://www.etalab.gouv.fr/licence-ouverte-open-licence/).
Le fichier DVF contient des données à caractère personnel : consultez les
conditions générales d'utilisation avant toute réutilisation en production
(pas de ré-identification indirecte, pas d'indexation par des moteurs de
recherche externes).

