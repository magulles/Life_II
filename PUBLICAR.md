# Cómo publicar la web (una sola vez)

1. **Crear el repositorio en GitHub**
   - Entra en https://github.com/new
   - Nombre: `Life_II`. Visibilidad: **Public**.
   - No marques "Add a README" (ya lo tenemos). Pulsa *Create repository*.

2. **Subir la carpeta** (desde una terminal en `resultados_claude\web_life_ii`):

   ```bash
   git init
   git add .
   git commit -m "LIFE II beach width viewer"
   git branch -M main
   git remote add origin https://github.com/magulles/Life_II.git
   git push -u origin main
   ```

   (Si prefieres GitHub Desktop: *File → Add local repository* → esta carpeta → *Publish repository*.)

3. **Activar GitHub Pages**
   - En el repositorio: *Settings → Pages*.
   - *Source*: **Deploy from a branch**. *Branch*: `main`, carpeta **/docs**. *Save*.
   - En 1–2 minutos estará en https://magulles.github.io/Life_II/

4. **Para actualizar** (cambios en los datos o en la web): vuelve a exportar con
   `python tools/export_data.py ...`, y luego `git add . && git commit -m "..." && git push`.

Para hacerlo privado más adelante: *Settings → General → Danger Zone → Change visibility*. Ojo: en una
cuenta gratuita, GitHub Pages deja de funcionar si el repositorio pasa a privado.

Este fichero es solo para ti; puedes borrarlo antes de subir o dejarlo, no afecta a la web.
