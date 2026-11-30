---
name: global-health-dbs
description: 全球公共健康数据库访问技能 — 覆盖儿科/营养/老龄化/健康行为共19个国际队列/调查数据库的元数据查询、数据获取、变量协调与R分析管线。当用户提到NHANES/NHIS/NSCH/Add Health/CHNS/KNHANES/GSHS/HBSC/CHARLS/ELSA/HRS/CLHLS/SHARE/KLoSA/LASI/CRELES或需要进行跨数据库儿科/老龄化/营养分析时自动激活。
allowed-tools: Read Write Edit Bash
metadata: {"version": "1.0", "skill-author": "user"}
---

# Global Health Databases Skill

Access, harmonize, and analyze 14 international population health databases covering aging, nutrition, health behaviors, and longitudinal outcomes across 8 countries/regions.

---

## Phase 0: Database Registry

### Aging Studies (Gateway to Global Aging Data harmonized)

| DB | Country | N | Waves | Years | Access | Gateway | IPUMS |
|----|---------|---|-------|-------|--------|---------|-------|
| **HRS** | US | ~20,000 | 15 | 1992–2022 | [hrsdata.isr.umich.edu](https://hrsdata.isr.umich.edu) | Y | N |
| **ELSA** | UK | ~12,000 | 10 | 2002–2023 | [ukdataservice.ac.uk](https://ukdataservice.ac.uk) | Y | N |
| **SHARE** | EU+IL | ~140,000 | 9 | 2004–2022 | [share-eric.eu](https://share-eric.eu/data/data-access) | Y | N |
| **CHARLS** | China | ~17,000 | 5 | 2011–2020 | [charls.org.cn](https://charls.org.cn) | Y | N |
| **CLHLS** | China | ~35,000 | 8 | 1998–2018 | [opendata.pku.edu.cn](https://opendata.pku.edu.cn) | Y | N |
| **KLoSA** | Korea | ~10,000 | 8 | 2006–2022 | [survey.keis.or.kr](https://survey.keis.or.kr/eng/klosa) | Y | N |
| **LASI** | India | ~60,000 | 2 | 2017–2020 | [lasi-dad.org](https://lasi-dad.org) | Y | N |
| **CRELES** | Costa Rica | ~8,000 | 5 | 2005–2019 | [creles.berkeley.edu](https://creles-download.demog.berkeley.edu) | Y | N |

### Cross-Sectional & Panel Health Surveys

| DB | Country | N | Period | Access | IPUMS | Programmatic |
|----|---------|---|--------|--------|-------|-------------|
| **NHANES** | US | ~5,000/yr | 1999–2024 (continuous) | [wwwn.cdc.gov/nchs/nhanes](https://wwwn.cdc.gov/nchs/nhanes) | N | **nhanesA** (CRAN) |
| **NHIS** | US | ~30,000/yr | 1963–2024 (annual) | [cdc.gov/nchs/nhis](https://cdc.gov/nchs/nhis) | **Y** | **ipumsr** (CRAN) |
| **KNHANES** | Korea | ~8,000/yr | 1998–2023 (continuous) | [knhanes.kdca.go.kr](https://knhanes.kdca.go.kr) | N | Download only |
| **CHNS** | China | ~16,000 | 11 waves 1989–2015 | [cpc.unc.edu/projects/china](https://www.cpc.unc.edu/projects/china) | N | Download only |
| **Add Health** | US | ~20,000 | 5 waves 1994–2022 | [addhealth.cpc.unc.edu](https://addhealth.cpc.unc.edu) | N | lodown scripts |
| **GSHS** | WHO | varies | 2003–2020 (cross-sect.) | [who.int/gshs](https://www.who.int/teams/noncommunicable-diseases/surveillance/data) | N | rgho (CRAN) |

### Pediatric-Specific Databases

| DB | Country | N | Age Range | Period | Access | Programmatic |
|----|---------|---|-----------|--------|--------|-------------|
| **NSCH** | US | ~50,000/yr | 0–17yr | 2016– (annual) | [census.gov/nsch](https://www.census.gov/nsch) | Download only |
| **HBSC** | 50+ countries | ~220,000/wave | 11–15yr | 1983– (every 4yr) | [hbsc.org](https://www.hbsc.org) | Download only |
| **MICS** | 118 countries | varies | 0–5yr primarily | 1995– (every 5yr) | [mics.unicef.org](https://mics.unicef.org) | Download only |

**Pediatric value of existing databases:**
- **NHANES**: 0–17yr anthropometry, blood lead, vaccination, anemia, developmental screening, environmental exposures
- **NHIS**: 0–17yr asthma, ADHD, autism prevalence, healthcare access, family poverty ratio
- **Add Health**: 12–42yr longitudinal, obesity trajectories, adolescent mental health, peer effects, substance use
- **CHNS**: 0–18yr anthropometry, 3-day dietary recalls, nutrition transition across 11 waves
- **KNHANES**: 0–17yr Korean child growth standards, nutrition, environmental biomarkers
- **GSHS**: 13–17yr cross-national adolescent health behaviors, tobacco, alcohol, diet, physical activity

### Registration Priority (Pediatric Focus)

| Priority | Database | URL | Age | Why |
|----------|----------|-----|-----|-----|
| ⭐⭐⭐ Ready | NHANES | nhanesA R package | 0–80+ | Instant API access |
| ⭐⭐⭐ Ready | NHIS | IPUMS ipumsr R package | 0–80+ | Key already configured |
| ⭐⭐⭐ Apply | Add Health | [addhealth.cpc.unc.edu](https://addhealth.cpc.unc.edu) | 12–42 | Only US adolescent longitudinal |
| ⭐⭐⭐ Apply | CHNS | [cpc.unc.edu/projects/china](https://www.cpc.unc.edu/projects/china) | 0–80+ | Best China child nutrition data |
| ⭐⭐ Apply | NSCH | [census.gov/nsch](https://www.census.gov/nsch) | 0–17 | Parent-reported child health, ADHD, ASD, ACEs |
| ⭐⭐ Apply | KNHANES | [knhanes.kdca.go.kr](https://knhanes.kdca.go.kr) | 0–80+ | Korea child health benchmark |
| ⭐ Apply | HBSC | [hbsc.org](https://www.hbsc.org) | 11–15 | Cross-national adolescent health |

---

## Phase 1: Self-Check — Package & Data Inventory

### 1.1 R Package Availability

```r
# Check which packages are installed
required <- c("nhanesA", "ipumsr", "rgho", "haven", "data.table", "survey", "ggplot2")
installed <- required %in% installed.packages()[,"Package"]
cat(paste0(required, ": ", ifelse(installed, "INSTALLED", "MISSING"), "\n"))
```

Install missing packages:
```r
install.packages(c("nhanesA", "ipumsr", "rgho", "haven", "survey"))
```

### 1.2 Data Inventory Check

For each database the project intends to use, verify:

```
[DB_NAME] Registration: CONFIRMED / NOT YET
[DB_NAME] Data downloaded: YES at <path> / NO
[DB_NAME] File count: N files, M GB
[DB_NAME] File format: SAS / Stata / CSV / XPT
```

### 1.3 Self-Check Output Format

```
## Global Health DB Self-Check

### Installed R Packages
nhanesA: ✅  | ipumsr: ✅  | rgho: ✅  | haven: ✅  | survey: ✅

### NHANES
- nhanesA connectivity: ✅ (CDC API reachable)
- Recent tables: 1234 tables from 1999-2024 cycles available

### IPUMS NHIS
- ipumsr: ✅
- API key: SET / NOT SET
- Extract history: N recent extracts

### Aging Studies via Gateway
| DB      | Registration | Data Downloaded | Path                          |
|---------|-------------|-----------------|-------------------------------|
| CHARLS  | ✅          | YES             | 结果文件/data/charls_raw/      |
| HRS     | ❌          | NO              | —                             |
| ...     | ...         | ...             | ...                           |
```

---

## Phase 2: Data Access — By Tier

### Tier 1: Direct R API Access (no manual download needed)

#### NHANES (nhanesA)

```r
library(nhanesA)

# List all tables in a cycle
nhanesTables("DEMO", 2017)  # Demographics tables, 2017-2018 cycle
nhanesTables("LAB", 2017)   # Laboratory tables
nhanesTables("Q", 2017)     # Questionnaire tables
nhanesTables("EXAM", 2017)  # Examination tables

# Get variable-level documentation
nhanesTableVars("DEMO", "DEMO_J")

# Download a table
demo <- nhanes("DEMO_J")        # Demographics
bmx  <- nhanes("BMX_J")         # Body measures (BMI, waist circumference)
bp   <- nhanes("BPX_J")         # Blood pressure
lab  <- nhanes("CBC_J")         # Complete blood count
ghb  <- nhanes("GHB_J")         # Glycohemoglobin (HbA1c)

# Merge by SEQN
merged <- Reduce(function(x, y) merge(x, y, by = "SEQN", all = TRUE),
                  list(demo, bmx, bp, lab))

# Search across all cycles for a variable
nhanesSearch("depression", ignore.case = TRUE)
nhanesSearch("smoking", ignore.case = TRUE)
```

NHANES cycles: 1999-2000 = "A", 2001-2002 = "B" ... 2017-2018 = "J", plus pre-pandemic 2017–2020 = "P_NHANES".

#### IPUMS NHIS (ipumsr)

```r
library(ipumsr)

# Set API key (get from https://account.ipums.org)
set_ipums_api_key("YOUR_KEY", save = TRUE)

# Define an extract
extract <- define_extract_nhis(
  description = "Maternal autoimmune autism study",
  samples = c("ihis2022","ihis2021","ihis2020"),
  variables = c(
    "AGE", "SEX", "RACENEW", "HISPAN_I", "EDUC",
    "BMI", "HYPERTEN", "DIABETES", "ASTHMA", "ARTHRITIS",
    "HEIGHT", "WEIGHT", "SMOKEV", "DRINKYR",
    "REGION", "POVERTY", "MARST"
  )
)

# Submit and wait
submitted <- submit_extract(extract)
completed <- wait_for_extract(submitted)

# Download
filepath <- download_extract(completed)
data <- read_ipums_micro(filepath)
```

#### GSHS (rgho)

```r
library(rgho)

# Search available indicators
search_gho("adolescent obesity")
search_gho("tobacco")

# Download specific indicators
gshs_data <- get_gho_data(
  indicator = "NCD_OBESITY_15_19",
  region = "GLOBAL"
)
```

### Tier 2: Direct Download (public, no registration)

These databases allow anonymous download:

| DB | Download URL | Format |
|----|-------------|--------|
| NHANES | `https://wwwn.cdc.gov/nchs/nhanes/continuousnhanes/default.aspx` | XPT/SAS |
| NHIS (public) | `https://www.cdc.gov/nchs/nhis/data-questionnaires-documentation.htm` | CSV/SAS |
| GSHS | `https://www.who.int/teams/noncommunicable-diseases/surveillance/data` | CSV |

### Tier 3: Registration Required (free, academic)

All 8 Gateway-aging studies + CHNS + Add Health + KNHANES require registration:

| DB | Registration Time | Approval Wait | Data Format |
|----|-------------------|---------------|-------------|
| CHARLS | 1–2 days | 3–7 days | Stata/SAS |
| HRS | 1–2 days | Immediate | SAS/Stata/SPSS |
| ELSA | 2–3 days (UKDS) | 1–3 days | Stata/SPSS |
| SHARE | 3–7 days (application) | 1–4 weeks | Stata/SPSS |
| CLHLS | 1–2 days | 3–7 days | Stata/SAS |
| KLoSA | 1–2 days | 3–7 days | Stata/SAS |
| LASI | 1–2 days | ~1 week | Stata/CSV |
| CRELES | 1–2 days | 3–7 days | Stata/CSV |
| CHNS | 2–3 days | 3–7 days | SAS/Stata |
| Add Health | 2–3 days | 1–4 weeks | SAS/Stata/SPSS |
| KNHANES | 1–2 days | 1–3 days | SAS/SPSS |

### Tier 4: Restricted-Use Data

Some linked data (Medicare, mortality, geographic) requires additional DUA (Data Use Agreement):

- **HRS**: Linked Medicare/Medicaid, SSA earnings, NDI mortality
- **Add Health**: Genotype data, contextual data (restricted-use contract)
- **NHANES**: Linked mortality (NDI), linked Medicare

---

## Phase 3: Data Loading & Harmonization

### 3.1 Standard Data Loading

```r
library(data.table)
library(haven)

# SAS → data.table
dt <- as.data.table(read_sas("结果文件/data/charls_raw/harmonized_charls_h.dta"))

# Stata → data.table
dt <- as.data.table(read_dta("结果文件/data/hrs_raw/randhrs1992_2020v2.dta"))

# XPT (NHANES) → data.table
dt <- as.data.table(read_xpt("结果文件/data/nhanes_raw/DEMO_J.XPT"))

# CSV (large) → data.table
dt <- fread("结果文件/data/chns_raw/longitudinal.csv")
```

### 3.2 Gateway to Global Aging Data Harmonization

Gateway (g2aging.org) creates harmonized datasets with common variable names across 8 aging studies. Key harmonized domains:

| Domain | Gateway Prefix | Example Variables |
|--------|---------------|-------------------|
| Demographics | `r*` | `ragender`, `raedyrs`, `rameduc`, `raedegrm` |
| Health Conditions | `r*` | `rhearte`, `rdiabe`, `rhibpe`, `rcancre`, `rlunge` |
| Physical Functioning | `r*` | `radl*`, `riadl*`, `rmobil*` |
| Cognition | `r*` | `rcogscore`, `rcogword`, `rcogcalc` |
| Biomarkers | `r*` | `rbmi`, `rwaist`, `rheight`, `rweight`, `rbloodp` |
| Mental Health | `r*` | `rcesd`, `rcesd*`, `rlone` |
| Health Behaviors | `r*` | `rsmokev`, `rcurrsmoke`, `rdrinkv`, `rdrinkd` |
| Healthcare Access | `r*` | `rhosp`, `rdocvis`, `rinsur` |
| Economic Status | `h*` | `hatota`, `hhousing`, `hdebt` |

**Gateway variable naming convention:**
- `r` prefix = respondent-level variable
- `h` prefix = household-level variable
- `w` prefix = weight variable

To use harmonized data:
1. Register with each study separately at its portal
2. Download the Gateway-harmonized version (select "Harmonized" option)
3. Gateway harmonized files have consistent variable names — same R script works across all 8 studies

### 3.3 Cross-Study Variable Mapping

Common aging study variables and their source-specific names:

```
Variable          | HRS          | CHARLS      | ELSA         | SHARE
------------------|--------------|-------------|--------------|------------
Age               | rabyear      | ba002       | indager      | dn003_
Gender            | ragender     | ba000_w2_2  | dhsex        | dn042_
Education years   | raedyrs      | bd001       | edqual       | dn041_
Height            | rheight      | qi002       | heghtm       | dn020_
Weight            | rweight      | qi003       | hewghtk      | dn021_
BMI               | rbmi         | qn002       | hebmi        | dn169_
CES-D score       | rcesd        | dc*         | pscetra      | mh*_eu
Self-rated health | shlt         | da002       | hehelf       | sphus
Smoking           | rsmoken      | da051       | heska        | br002_
Diabetes          | rdiab        | da007s2     | hediab       | ph006d15
Hypertension      | rhibpe       | da007s5     | hedibp       | ph006d1
Heart disease     | rhearte      | da007s1     | hehrt        | ph006d1
BMI               | rbmi         | qn002       | hebmi        | dn169_

*Gateway-harmonized variable names are consistent across all 8 studies, use those when available.
```

---

## Phase 4: Analysis Workflow

### 4.1 Pipeline Integration

This skill integrates with the existing R MCP analysis pipeline. Follow the project structure:

```
项目根目录/
├── 工程文件/
│   ├── module0_db_inventory.R          # Database registration + data download tracker
│   ├── module1_descriptive.R           # Cross-DB demographics, missing patterns
│   ├── module2_association.R           # Pooled or meta-analysis across databases
│   ├── module3_longitudinal.R          # Longitudinal/trajectory analysis
│   ├── module4_harmonized.R            # Gateway-harmonized multi-country analysis
│   ├── extract_nhanes.R               # NHANES data extraction (nhanesA)
│   ├── extract_ipums_nhis.R           # IPUMS NHIS data extraction (ipumsr)
│   ├── extract_<database>.R           # Per-DB extraction scripts
│   └── generate_report.py             # DOCX report generator
│
├── 结果文件/
│   ├── data/
│   │   ├── nhanes_raw/                 # Raw NHANES XPT files
│   │   ├── charls_raw/                 # Raw CHARLS Stata/SAS files
│   │   ├── hrs_raw/                    # Raw HRS files
│   │   ├── gateway_harmonized/         # Gateway harmonized files
│   │   └── pooled/                     # Analysis-ready pooled datasets
│   ├── tables/
│   │   ├── db_inventory.csv            # Database metadata + status
│   │   ├── variable_crosswalk.csv      # Cross-DB variable harmonization map
│   │   └── results_*.csv               # Analysis output tables
│   └── figures/
│       └── forest_plot_*.png           # Publication figures
│
└── db_registry.json                    # Database metadata registry (machine-readable)
```

### 4.2 NHANES Analysis Template

```r
library(nhanesA)
library(data.table)
library(survey)

# 1. Download multiple cycles
cycles <- c("J", "I", "H")  # 2017-18, 2015-16, 2013-14
demo_list <- lapply(cycles, function(c) nhanes(paste0("DEMO_", c)))
bmx_list  <- lapply(cycles, function(c) nhanes(paste0("BMX_", c)))

# 2. Stack cycles
demo_all <- rbindlist(demo_list, fill = TRUE, idcol = "cycle")
bmx_all  <- rbindlist(bmx_list, fill = TRUE, idcol = "cycle")

# 3. Merge
merged <- merge(demo_all, bmx_all, by = c("SEQN", "cycle"), all = TRUE)

# 4. Survey design (accounting for NHANES complex sampling)
# MEC 2-year weights: WTMEC2YR, strata: SDMVSTRA, PSU: SDMVPSU
design <- svydesign(
  ids = ~SDMVPSU,
  strata = ~SDMVSTRA,
  weights = ~WTMEC2YR,
  nest = TRUE,
  data = merged[!is.na(WTMEC2YR)]
)

# 5. Estimate
svymean(~BMXBMI, design, na.rm = TRUE)
svyby(~BMXBMI, ~RIAGENDR, design, svymean, na.rm = TRUE)
```

### 4.3 Gateway Multi-Country Analysis Template

```r
library(data.table)
library(metafor)

# Load harmonized files from each country
hrs     <- fread("结果文件/data/gateway_harmonized/hrs_h.csv")
elsa    <- fread("结果文件/data/gateway_harmonized/elsa_h.csv")
share   <- fread("结果文件/data/gateway_harmonized/share_h.csv")
charls  <- fread("结果文件/data/gateway_harmonized/charls_h.csv")

# Standardize variable selection (Gateway makes this identical across DBs)
select_vars <- function(dt) {
  dt[, .(
    db = .db,  # add database identifier
    age = ragey, sex = ragender, edu = raedyrs,
    bmi = rbmi, diabetes = rdiabe, hyperten = rhibpe,
    cesd = rcesd, smoke = rsmoken, drink = rdrinkv,
    weight = rwtcrps  # cross-sectional weight
  )]
}

pooled <- rbindlist(list(
  select_vars(hrs)[, db := "HRS"],
  select_vars(elsa)[, db := "ELSA"],
  select_vars(share)[, db := "SHARE"],
  select_vars(charls)[, db := "CHARLS"]
))

# Random-effects meta-analysis of diabetes prevalence by DB
meta_res <- rma.glmm(
  measure = "PLO",
  xi = diabetes_n, ni = total_n,
  data = pooled[, .(diabetes_n = sum(diabetes, na.rm = TRUE),
                    total_n = sum(!is.na(diabetes))),
                by = db]
)
```

---

## Phase 5: Output Files

### 5.1 Database Registry (`db_registry.json`)

```json
{
  "project": "Project Name",
  "created": "YYYY-MM-DD",
  "databases": [
    {
      "id": "charls",
      "name": "China Health and Retirement Longitudinal Study",
      "country": "China",
      "type": "aging_panel",
      "registration_status": "registered",
      "registration_date": "YYYY-MM-DD",
      "data_path": "结果文件/data/charls_raw/",
      "harmonized_path": "结果文件/data/gateway_harmonized/charls_h/",
      "waves_available": 5,
      "years": "2011-2020",
      "sample_size": 17000,
      "file_format": "Stata",
      "gateway_harmonized": true,
      "ipums_available": false,
      "api_access": false,
      "registration_url": "https://charls.org.cn",
      "notes": ""
    }
  ]
}
```

### 5.2 Variable Crosswalk (`variable_crosswalk.csv`)

```csv
domain,variable,label,charls_var,hrs_var,elsa_var,share_var,klosa_var,lasi_var,clhls_var,gateway_var
demo,age,Age at interview,ba002,rabyear,indager,dn003_,klosa_age,lasi_age,clhls_age,ragey
demo,sex,Gender (1=M 2=F),ba000_w2_2,ragender,dhsex,dn042_,klosa_sex,lasi_sex,clhls_sex,ragender
demo,education,Education years,bd001,raedyrs,edqual,dn041_,klosa_edu,lasi_edu,clhls_edu,raedyrs
health,bmi,Body Mass Index,qn002,rbmi,hebmi,dn169_,klosa_bmi,lasi_bmi,clhls_bmi,rbmi
health,diabetes,Diabetes diagnosis,da007s2,rdiabe,hediab,ph006d15,klosa_diab,lasi_diab,clhls_diab,rdiabe
health,hypertension,Hypertension diagnosis,da007s5,rhibpe,hedibp,ph006d1,klosa_htn,lasi_htn,clhls_htn,rhibpe
mental,cesd,CES-D depression score,dc001:dc010,rcesd,pscetra,mh*_eu,klosa_cesd,lasi_cesd,clhls_cesd,rcesd
behav,smoking,Current smoker,da051,rsmoken,heska,br002_,klosa_smoke,lasi_smoke,clhls_smoke,rsmoken
physical,adl,ADL limitations,db010:db016,radl*,headlb,mh*_adl,klosa_adl,lasi_adl,clhls_adl,radl*
cog,cognition,Cognitive score,dc001:dc030,rcogscore,cf*_total,mh*_cog,klosa_cog,lasi_cog,clhls_cog,rcogscore
```

### 5.3 Per-Database Data Dictionary (`<db>_codebook.md`)

For each database used in the project, generate a codebook extract:

```markdown
# CHARLS Codebook Extract
**Wave**: 2018 (Wave 4)
**Variables used**: 45
**Total variables in dataset**: 2,341

| Variable | Label | Type | Range | Missing codes |
|----------|-------|------|-------|---------------|
| ba002 | Age | numeric | 45-108 | -9 missing |
| ba000_w2_2 | Gender | numeric | 1=Male 2=Female | -9 missing |
| bd001 | Education years | numeric | 0-22 | -9 missing |
...
```

---

## Execution Rules

1. **Always check Tier 1 first**: NHANES via nhanesA, NHIS via IPUMS ipumsr can be queried directly without manual download. Use them first.
2. **Gateway harmonization is the default for multi-country aging analyses**: When comparing ≥2 aging studies, always use Gateway-harmonized variables to ensure comparability.
3. **Document registration status**: Track which databases are registered, downloaded, and analysis-ready in `db_registry.json`.
4. **Per-DB extraction scripts**: Write a dedicated `extract_<db>.R` for each database. Never embed DB-specific extraction logic in analysis modules.
5. **Variable crosswalk is mandatory** for multi-DB projects: create `variable_crosswalk.csv` before any pooled analysis.
6. **Survey weights**: Always account for complex survey design (svydesign for NHANES, provided weights for aging studies). Document which weight variable is used.
7. **Data never leaves the project**: Downloaded raw data stays in `结果文件/data/<db>_raw/`. Only cleaned/derived datasets go to `结果文件/data/pooled/`.
8. **Reproducibility**: Every data extraction and analysis script must be runnable from scratch. Commit `工程文件/` to git. Never commit raw data.
9. **NHANES cycles**: Continuous NHANES uses 2-year cycles. Letter suffix: A=1999-2000, B=2001-2002 ... J=2017-2018, P=2017-Mar2020 pre-pandemic.
10. **IPUMS extract limit**: IPUMS extracts can include multiple NHIS years in one request. Define the extract once with all needed variables and samples, rather than requesting separately.
