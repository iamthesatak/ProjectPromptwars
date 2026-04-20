// Initialize PDF.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// App State
let pdfDoc = null;
let pageNum = 1;
let pageIsRendering = false;
let pageNumIsPending = null;
let scale = 1.5; // Default scale to look sharp
let currentFileBytes = null;
let currentFileName = "Document.pdf";

let currentTool = 'pan'; // 'pan' or 'text'
// annotations structure: { pageNum: [ {id, text, x, y, size, color} ] }
// x, y, size are based on unscaled (scale=1.0) coordinates
let annotations = {}; 
let selectedAnnotationId = null;

// DOM Elements
const canvas = document.getElementById('pdf-canvas');
const ctx = canvas.getContext('2d');
const canvasWrapper = document.getElementById('canvas-wrapper');
const textLayer = document.getElementById('text-layer');
const zoomVal = document.getElementById('zoom-val');
const viewerContainer = document.getElementById('viewer-container');
const btnDeleteText = document.getElementById('btn-delete-text');

// -- File Upload --
document.getElementById('file-upload').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file || file.type !== "application/pdf") {
        alert("Please upload a valid PDF file.");
        return;
    }
    
    currentFileName = file.name;
    document.getElementById('doc-title').textContent = currentFileName;
    
    const fileReader = new FileReader();
    fileReader.onload = function(ev) {
        currentFileBytes = ev.target.result;
        const typedarray = new Uint8Array(currentFileBytes);

        pdfjsLib.getDocument(typedarray).promise.then(pdfDoc_ => {
            pdfDoc = pdfDoc_;
            document.getElementById('page-count').textContent = pdfDoc.numPages;
            
            // Transition screens
            document.getElementById('upload-screen').classList.add('hidden');
            document.getElementById('workspace-screen').classList.remove('hidden');
            
            renderPage(pageNum);
        }).catch(err => {
            alert("Error rendering PDF: " + err.message);
        });
    }
    fileReader.readAsArrayBuffer(file);
});

// -- Close --
document.getElementById('btn-close').addEventListener('click', () => {
    pdfDoc = null;
    pageNum = 1;
    currentFileBytes = null;
    annotations = {};
    document.getElementById('workspace-screen').classList.add('hidden');
    document.getElementById('upload-screen').classList.remove('hidden');
    document.getElementById('file-upload').value = ""; // reset input
});

// -- Rendering --
function renderPage(num) {
    pageIsRendering = true;
    
    pdfDoc.getPage(num).then(page => {
        const viewport = page.getViewport({ scale });
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        
        canvasWrapper.style.width = viewport.width + 'px';
        canvasWrapper.style.height = viewport.height + 'px';
        
        const renderCtx = {
            canvasContext: ctx,
            viewport: viewport
        };
        
        page.render(renderCtx).promise.then(() => {
            pageIsRendering = false;
            if (pageNumIsPending !== null) {
                renderPage(pageNumIsPending);
                pageNumIsPending = null;
            }
        });
        
        document.getElementById('page-num').value = num;
        zoomVal.textContent = Math.round(scale * 100) + '%';
        
        renderTextLayer();
    });
}

function queueRenderPage(num) {
    if (pageIsRendering) {
        pageNumIsPending = num;
    } else {
        renderPage(num);
    }
}

// -- Pagination --
const onPrevPage = () => {
    if (pageNum <= 1) return;
    pageNum--;
    queueRenderPage(pageNum);
};

const onNextPage = () => {
    if (pageNum >= pdfDoc.numPages) return;
    pageNum++;
    queueRenderPage(pageNum);
};

document.getElementById('btn-prev').addEventListener('click', onPrevPage);
document.getElementById('btn-next').addEventListener('click', onNextPage);
document.getElementById('page-num').addEventListener('change', (e) => {
    let num = parseInt(e.target.value);
    if(num >= 1 && num <= pdfDoc.numPages) {
        pageNum = num;
        queueRenderPage(pageNum);
    }
});

// -- Zoom --
document.getElementById('btn-zoom-in').addEventListener('click', () => {
    if(scale >= 3.0) return;
    scale += 0.25;
    queueRenderPage(pageNum);
});

document.getElementById('btn-zoom-out').addEventListener('click', () => {
    if(scale <= 0.5) return;
    scale -= 0.25;
    queueRenderPage(pageNum);
});

// -- Toolbar & Tools --
const toolPan = document.getElementById('tool-pan');
const toolText = document.getElementById('tool-text');
const textSettings = document.getElementById('text-settings');

function setTool(tool) {
    currentTool = tool;
    if (tool === 'pan') {
        toolPan.classList.add('active');
        toolText.classList.remove('active');
        textSettings.classList.add('hidden');
        viewerContainer.classList.add('panning');
        viewerContainer.classList.remove('adding-text');
        deselectAllAnnotations();
    } else if (tool === 'text') {
        toolText.classList.add('active');
        toolPan.classList.remove('active');
        textSettings.classList.remove('hidden');
        viewerContainer.classList.add('adding-text');
        viewerContainer.classList.remove('panning');
    }
}

toolPan.addEventListener('click', () => setTool('pan'));
toolText.addEventListener('click', () => setTool('text'));

// -- Text Annotation Logic --
function renderTextLayer() {
    textLayer.innerHTML = '';
    const pageAnnos = annotations[pageNum] || [];
    
    pageAnnos.forEach(anno => {
        const div = createTextElement(anno);
        textLayer.appendChild(div);
    });
}

function createTextElement(anno) {
    const div = document.createElement('div');
    div.classList.add('text-annotation');
    div.contentEditable = currentTool === 'text';
    div.dataset.id = anno.id;
    div.innerText = anno.text;
    
    // Position using scaled coordinates
    div.style.left = (anno.x * scale) + 'px';
    div.style.top = (anno.y * scale) + 'px';
    div.style.fontSize = (anno.size * scale) + 'px';
    div.style.color = anno.color;
    // Let font be Inter
    div.style.fontFamily = 'Inter, sans-serif';
    
    if (selectedAnnotationId === anno.id) {
        div.classList.add('selected');
    }

    // Events
    div.addEventListener('mousedown', (e) => {
        if (currentTool !== 'text') return;
        e.stopPropagation();
        selectAnnotation(anno.id, div);
    });

    div.addEventListener('input', (e) => {
        anno.text = div.innerText;
    });

    return div;
}

textLayer.addEventListener('mousedown', (e) => {
    if (currentTool !== 'text') return;
    if (e.target === textLayer) {
        // Clicked on empty space, create new text
        const rect = textLayer.getBoundingClientRect();
        const offsetX = e.clientX - rect.left;
        const offsetY = e.clientY - rect.top;

        const unscaledX = offsetX / scale;
        const unscaledY = offsetY / scale;

        const newAnno = {
            id: 'anno_' + Date.now(),
            text: 'Text',
            x: unscaledX,
            y: unscaledY,
            size: parseInt(document.getElementById('font-size').value),
            color: document.getElementById('font-color').value
        };

        if (!annotations[pageNum]) annotations[pageNum] = [];
        annotations[pageNum].push(newAnno);
        
        renderTextLayer();
        selectAnnotation(newAnno.id, textLayer.querySelector(`[data-id="${newAnno.id}"]`));
        
        // Focus the newly added text
        const newlyAdded = textLayer.querySelector(`[data-id="${newAnno.id}"]`);
        if(newlyAdded) {
            newlyAdded.focus();
            document.execCommand('selectAll', false, null);
        }
    } else {
        // Deselect if clicking outside selected anno but not on textLayer directly? 
        // e.target check handles it.
    }
});

function selectAnnotation(id, elem) {
    deselectAllAnnotations();
    selectedAnnotationId = id;
    if (elem) elem.classList.add('selected');
    
    btnDeleteText.disabled = false;
    
    // populate settings
    const anno = findAnnotation(id);
    if(anno) {
        document.getElementById('font-size').value = anno.size;
        document.getElementById('font-color').value = anno.color;
    }
}

function deselectAllAnnotations() {
    selectedAnnotationId = null;
    document.querySelectorAll('.text-annotation').forEach(el => el.classList.remove('selected'));
    btnDeleteText.disabled = true;
}

function findAnnotation(id) {
    if (!annotations[pageNum]) return null;
    return annotations[pageNum].find(a => a.id === id);
}

// Property updates
document.getElementById('font-size').addEventListener('change', (e) => {
    if(!selectedAnnotationId) return;
    const anno = findAnnotation(selectedAnnotationId);
    if(anno) {
        anno.size = parseInt(e.target.value);
        renderTextLayer();
        selectAnnotation(anno.id, textLayer.querySelector(`[data-id="${anno.id}"]`));
    }
});

document.getElementById('font-color').addEventListener('change', (e) => {
    if(!selectedAnnotationId) return;
    const anno = findAnnotation(selectedAnnotationId);
    if(anno) {
        anno.color = e.target.value;
        renderTextLayer();
        selectAnnotation(anno.id, textLayer.querySelector(`[data-id="${anno.id}"]`));
    }
});

btnDeleteText.addEventListener('click', () => {
    if(!selectedAnnotationId || !annotations[pageNum]) return;
    annotations[pageNum] = annotations[pageNum].filter(a => a.id !== selectedAnnotationId);
    deselectAllAnnotations();
    renderTextLayer();
});


// -- Draggable Canvas Panning --
let isDraggingCanvas = false;
let startPanX, startPanY, scrollLeft, scrollTop;

viewerContainer.addEventListener('mousedown', (e) => {
    if (currentTool === 'pan') {
        isDraggingCanvas = true;
        startPanX = e.pageX - viewerContainer.offsetLeft;
        startPanY = e.pageY - viewerContainer.offsetTop;
        scrollLeft = viewerContainer.scrollLeft;
        scrollTop = viewerContainer.scrollTop;
    }
});
viewerContainer.addEventListener('mouseleave', () => { isDraggingCanvas = false; });
viewerContainer.addEventListener('mouseup', () => { isDraggingCanvas = false; });
viewerContainer.addEventListener('mousemove', (e) => {
    if (!isDraggingCanvas || currentTool !== 'pan') return;
    e.preventDefault();
    const x = e.pageX - viewerContainer.offsetLeft;
    const y = e.pageY - viewerContainer.offsetTop;
    const walkX = (x - startPanX) * 1.5; 
    const walkY = (y - startPanY) * 1.5;
    viewerContainer.scrollLeft = scrollLeft - walkX;
    viewerContainer.scrollTop = scrollTop - walkY;
});


// -- Export functionality --
document.getElementById('btn-export').addEventListener('click', async () => {
    if (!currentFileBytes) return;
    
    const btn = document.getElementById('btn-export');
    const originalText = btn.innerHTML;
    btn.innerHTML = '<span class="material-icons">hourglass_empty</span> Processing...';
    btn.disabled = true;

    try {
        const { PDFDocument, rgb } = PDFLib;
        const pdfDocToExport = await PDFDocument.load(currentFileBytes);
        const pages = pdfDocToExport.getPages();
        
        // Embed a standard font (can't easily embed Inter without providing TTF bytes, so we use Helvetica)
        const helveticaFont = await pdfDocToExport.embedFont(PDFLib.StandardFonts.Helvetica);

        // We stored coords assuming top-left origin. PDF is bottom-left origin.
        // And PDF coordinates are unscaled points.
        for (const [pNumStr, annos] of Object.entries(annotations)) {
            const pNum = parseInt(pNumStr);
            const page = pages[pNum - 1];
            if (!page) continue;
            
            const { height: pageHeight } = page.getSize();
            
            for (const anno of annos) {
                // Parse hex color natively
                let colorHex = anno.color.replace('#', '');
                let r = parseInt(colorHex.substring(0,2), 16) / 255;
                let g = parseInt(colorHex.substring(2,4), 16) / 255;
                let b = parseInt(colorHex.substring(4,6), 16) / 255;

                // PDF-lib draws text from baseline, not top. We must shift Y down by font size roughly to match CSS text top position.
                // It approximates: CSS Top = PDF (pageHeight - y) - (font ascender)
                const yPos = pageHeight - anno.y - anno.size;

                page.drawText(anno.text, {
                    x: anno.x,
                    y: yPos,
                    size: anno.size,
                    font: helveticaFont,
                    color: rgb(r, g, b)
                });
            }
        }

        const pdfBytes = await pdfDocToExport.save();
        
        // Trigger download
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = currentFileName.replace('.pdf', '_edited.pdf');
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        
    } catch(err) {
        alert("Failed to export PDF: " + err.message);
        console.error(err);
    } finally {
        btn.innerHTML = originalText;
        btn.disabled = false;
    }
});
