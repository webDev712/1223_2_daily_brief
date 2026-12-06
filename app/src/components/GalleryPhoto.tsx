
import { useState } from "react";
import { createPortal } from "react-dom";
import './css/GalleryPhoto.css';

type GalleryPhotoProps = {
    url: string;
    deleteFunc: (url: string) => void;
    canDelete: boolean;
}

const GalleryPhoto = ({ url, deleteFunc, canDelete }: GalleryPhotoProps) => {
    const [showFullscreen, setShowFullscreen] = useState(false);
    return (
        <div className="gallery-photo-container" onClick={(e) => e.preventDefault()}>
            {showFullscreen && createPortal(
                <div className="confirm gallery-photo-fullscreen" onClick={(e) => {e.stopPropagation(); e.preventDefault(); setShowFullscreen(false)}} >
                    <div onClick={(e) => e.stopPropagation()}>
                        <span className="x" onClick={() => setShowFullscreen(false)}>x</span>
                        {canDelete && <span className="x delete" onClick={() => deleteFunc(url)}></span>}
                        <img src={url} alt="photo" className="fullscreen-photo"/>
                    </div>
                </div>,
                document.body
            )}
            <div className="thund-container" onClick={(e) => {e.stopPropagation(); setShowFullscreen(true)}} >
                {canDelete && <span className="x delete" onClick={() => deleteFunc(url)} ></span>}
                <img src={url} alt="photo" className="photo"/>
            </div>
        </div>
    );
}

export default GalleryPhoto;
